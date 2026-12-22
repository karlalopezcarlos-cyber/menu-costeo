"use server";

import { revalidatePath } from "next/cache";
import Decimal from "decimal.js";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { formatMoney } from "@/lib/format";
import { cuentaParaPagar, quitarEgresosDePagos, registrarEgresoDePago } from "@/lib/cuentas/egresos";
import { formatPurchaseFolio } from "@/lib/purchases/folio";
import { leeClave, leeClaves, type DocumentoPorPagar } from "@/lib/payments/documentos";
import { loQueSeLeDebe } from "@/lib/payments/deuda";
import { totalDeGasto } from "@/lib/gastos/desglose";

async function requireSupplier(organizationId: string, supplierId: string) {
  const supplier = await prisma.supplier.findFirst({ where: { id: supplierId, organizationId } });
  if (!supplier) throw new Error("Proveedor no encontrado.");
  return supplier;
}

type SaldoDeDocumento = {
  doc: DocumentoPorPagar;
  /** Como nombrarlo en el egreso de la cuenta: "Compra 00012" o el concepto del gasto. */
  etiqueta: string;
  total: Decimal;
  abonado: Decimal;
  remaining: Decimal;
};

/**
 * Cuanto se debe de uno o varios documentos, sean folios de compra o gastos.
 *
 * Todas las consultas van acotadas a la sucursal Y al proveedor, no solo al id del documento.
 * Esa clave viaja desde el navegador, asi que un gasto de otro proveedor (o de otra sucursal)
 * tiene que salir de aqui como "no encontrado" y no como algo que se puede abonar: si no,
 * bastaria con editar la clave para pagarle a quien no era.
 */
async function saldosDeDocumentos(
  sucursalId: string,
  supplierId: string,
  docs: DocumentoPorPagar[],
): Promise<SaldoDeDocumento[]> {
  const folios = docs.filter((d) => d.tipo === "folio").map((d) => d.folio);
  const expenseIds = docs.filter((d) => d.tipo === "gasto").map((d) => d.expenseId);

  const [purchaseGroups, folioPayments, gastos, gastoPayments] = await Promise.all([
    folios.length > 0
      ? prisma.purchase.groupBy({
          // Por tasas tambien: el impuesto se calcula por tasa y los subgrupos se pliegan por
          // folio mas abajo. Lo que se abona es el total de la factura, no su subtotal.
          by: ["folio", "ivaRate", "iepsRate"],
          where: { sucursalId, supplierId, folio: { in: folios } },
          _sum: { totalPrice: true },
        })
      : Promise.resolve([]),
    folios.length > 0
      ? prisma.supplierPayment.groupBy({
          by: ["folio"],
          where: { sucursalId, supplierId, folio: { in: folios } },
          _sum: { amount: true },
        })
      : Promise.resolve([]),
    expenseIds.length > 0
      ? prisma.expense.findMany({
          where: { id: { in: expenseIds }, sucursalId, supplierId },
          select: {
            id: true,
            concept: true,
            amount: true,
            ivaRate: true,
            pago: { select: { amount: true } },
          },
        })
      : Promise.resolve([]),
    expenseIds.length > 0
      ? prisma.supplierPayment.groupBy({
          by: ["expenseId"],
          where: { sucursalId, supplierId, expenseId: { in: expenseIds } },
          _sum: { amount: true },
        })
      : Promise.resolve([]),
  ]);

  const totalByFolio = new Map<number, Decimal>();
  for (const g of purchaseGroups) {
    const parcial = loQueSeLeDebe([
      { totalPrice: g._sum.totalPrice ?? 0, ivaRate: g.ivaRate, iepsRate: g.iepsRate },
    ]);
    totalByFolio.set(g.folio, (totalByFolio.get(g.folio) ?? new Decimal(0)).plus(parcial));
  }
  const paidByFolio = new Map(
    folioPayments
      .filter((g) => g.folio !== null)
      .map((g) => [g.folio as number, new Decimal(g._sum.amount ?? 0)]),
  );
  const gastoById = new Map(gastos.map((g) => [g.id, g]));
  const paidByGasto = new Map(
    gastoPayments.map((g) => [g.expenseId as string, new Decimal(g._sum.amount ?? 0)]),
  );

  const salida: SaldoDeDocumento[] = [];
  for (const doc of docs) {
    if (doc.tipo === "folio") {
      const total = totalByFolio.get(doc.folio) ?? new Decimal(0);
      const abonado = paidByFolio.get(doc.folio) ?? new Decimal(0);
      salida.push({
        doc,
        etiqueta: formatPurchaseFolio(doc.folio),
        total,
        abonado,
        remaining: total.minus(abonado),
      });
      continue;
    }
    const gasto = gastoById.get(doc.expenseId);
    if (!gasto) continue; // de otro proveedor, de otra sucursal, o ya no existe
    // Con IVA: el gasto guarda el subtotal y al proveedor se le debe el recibo completo.
    const total = new Decimal(totalDeGasto(gasto.amount, Number(gasto.ivaRate)));
    // Lo abonado desde Pagos mas, si lo hay, el egreso con que nacio pagado el gasto.
    const abonado = (paidByGasto.get(gasto.id) ?? new Decimal(0)).plus(gasto.pago?.amount ?? 0);
    salida.push({ doc, etiqueta: gasto.concept, total, abonado, remaining: total.minus(abonado) });
  }
  return salida;
}

/** Los campos que distinguen a que se aplica un abono. El CHECK de la base exige solo uno. */
function destinoDelPago(doc: DocumentoPorPagar) {
  return doc.tipo === "folio" ? { folio: doc.folio } : { expenseId: doc.expenseId };
}

/**
 * Los pagos NO respetan el cierre de periodo, a proposito.
 *
 * Un pago se fecha el dia en que salio el dinero, no el dia en que alguien lo captura, y los
 * pagos se capturan tarde por naturaleza: la factura de noviembre que se pago el 10 se registra
 * cuando llega el estado de cuenta. Con el candado puesto, un periodo cerrado jamas se podia
 * conciliar contra el banco.
 *
 * Se puede porque un pago no mueve el resultado del periodo: en el Estado de Resultados solo
 * entra en "Monto pagado" y en el saldo de proveedores, que son tesoreria y estan fuera de la
 * utilidad. El costo de ventas no se entera. Si algun dia un pago empieza a pesar en la
 * utilidad, este permiso hay que volverlo a pensar.
 */
/** Abono parcial (o total, si el monto cubre lo que falta) a un documento especifico. */
export async function addFolioPayment(
  _prevState: { error?: string } | undefined,
  formData: FormData,
): Promise<{ error?: string }> {
  try {
    const user = await requireSucursalContext();
    const supplierId = String(formData.get("supplierId") ?? "");
    const doc = leeClave(String(formData.get("doc") ?? ""));
    const amountRaw = String(formData.get("amount") ?? "");
    const paidDateRaw = String(formData.get("paidDate") ?? "");
    const accountId = String(formData.get("accountId") ?? "").trim() || null;
    if (!supplierId || !doc || !paidDateRaw) {
      throw new Error("Datos invalidos.");
    }
    const proveedor = await requireSupplier(user.organizationId, supplierId);
    const cuenta = await cuentaParaPagar(user, accountId);

    const amount = new Decimal(amountRaw || "0");
    if (amount.lte(0)) throw new Error("El abono debe ser mayor a cero.");

    const [saldo] = await saldosDeDocumentos(user.sucursalId, supplierId, [doc]);
    if (!saldo) throw new Error("Ese documento no es de este proveedor.");
    if (saldo.remaining.lte(0)) throw new Error("Eso ya esta completamente pagado.");
    if (amount.gt(saldo.remaining)) {
      throw new Error(
        `El abono no puede ser mayor al saldo pendiente (${formatMoney(saldo.remaining.toNumber())}).`,
      );
    }

    const paidDate = new Date(`${paidDateRaw}T00:00:00.000Z`);
    await prisma.$transaction(async (tx) => {
      const pago = await tx.supplierPayment.create({
        data: {
          organizationId: user.organizationId,
          sucursalId: user.sucursalId,
          supplierId,
          ...destinoDelPago(doc),
          amount: amount.toString(),
          paidDate,
          createdByUserId: user.id,
        },
        select: { id: true },
      });
      if (cuenta) {
        await registrarEgresoDePago(tx, {
          user,
          cuenta,
          supplierPaymentId: pago.id,
          amount: amount.toString(),
          date: paidDate,
          concept: `Pago a ${proveedor.name} (${saldo.etiqueta})`,
        });
      }
    });

    revalidatePath(`/payments/${supplierId}`);
    revalidatePath("/payments");
    revalidatePath("/accounts");
    return {};
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo registrar el abono." };
  }
}

/**
 * Liquida de un jalon lo que falte de uno o varios documentos (equivale a marcarlos "Pagado").
 * Se usa tanto para el checkbox individual como para "Pagar todo lo seleccionado".
 */
export async function settleFolios(formData: FormData): Promise<{ error?: string }> {
  try {
  const user = await requireSucursalContext();
  const supplierId = String(formData.get("supplierId") ?? "");
  const docs = leeClaves(String(formData.get("docs") ?? ""));
  const paidDateRaw = String(formData.get("paidDate") ?? "");
  const accountId = String(formData.get("accountId") ?? "").trim() || null;
  if (!supplierId || docs.length === 0 || !paidDateRaw) throw new Error("Datos invalidos.");
  const proveedor = await requireSupplier(user.organizationId, supplierId);
  const cuenta = await cuentaParaPagar(user, accountId);

  const saldos = await saldosDeDocumentos(user.sucursalId, supplierId, docs);
  const paidDate = new Date(`${paidDateRaw}T00:00:00.000Z`);
  const toCreate = saldos.filter((t) => t.remaining.gt(0));
  if (toCreate.length > 0) {
    await prisma.$transaction(async (tx) => {
      for (const t of toCreate) {
        const pago = await tx.supplierPayment.create({
          data: {
            organizationId: user.organizationId,
            sucursalId: user.sucursalId,
            supplierId,
            ...destinoDelPago(t.doc),
            amount: t.remaining.toString(),
            paidDate,
            createdByUserId: user.id,
          },
          select: { id: true },
        });
        if (cuenta) {
          await registrarEgresoDePago(tx, {
            user,
            cuenta,
            supplierPaymentId: pago.id,
            amount: t.remaining.toString(),
            date: paidDate,
            concept: `Pago a ${proveedor.name} (${t.etiqueta})`,
          });
        }
      }
    });
  }

  revalidatePath(`/payments/${supplierId}`);
  revalidatePath("/payments");
  revalidatePath("/accounts");
  return {};
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo registrar el pago." };
  }
}

/** Deshace todos los abonos de uno o varios documentos (equivale a desmarcar "Pagado"). */
export async function resetFolios(formData: FormData): Promise<{ error?: string }> {
  try {
  const user = await requireSucursalContext();
  const supplierId = String(formData.get("supplierId") ?? "");
  const docs = leeClaves(String(formData.get("docs") ?? ""));
  if (!supplierId || docs.length === 0) throw new Error("Datos invalidos.");
  await requireSupplier(user.organizationId, supplierId);

  const folios = docs.filter((d) => d.tipo === "folio").map((d) => d.folio);
  const expenseIds = docs.filter((d) => d.tipo === "gasto").map((d) => d.expenseId);

  const pagos = await prisma.supplierPayment.findMany({
    where: {
      sucursalId: user.sucursalId,
      supplierId,
      OR: [
        ...(folios.length > 0 ? [{ folio: { in: folios } }] : []),
        ...(expenseIds.length > 0 ? [{ expenseId: { in: expenseIds } }] : []),
      ],
    },
    select: { id: true },
  });
  if (pagos.length === 0) return {};

  await prisma.$transaction(async (tx) => {
    // Primero los egresos: si alguno ya esta conciliado, esto revienta y no se borra el pago.
    await quitarEgresosDePagos(tx, { user, supplierPaymentIds: pagos.map((p) => p.id) });
    await tx.supplierPayment.deleteMany({ where: { id: { in: pagos.map((p) => p.id) } } });
  });

  revalidatePath(`/payments/${supplierId}`);
  revalidatePath("/payments");
  revalidatePath("/accounts");
  return {};
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo quitar el pago." };
  }
}

/** Elimina un abono antiguo que no esta aplicado a nada (ya no se pueden crear nuevos asi). */
export async function deleteAdvancePayment(formData: FormData): Promise<{ error?: string }> {
  try {
  const user = await requireSucursalContext();
  const id = String(formData.get("id") ?? "");
  const supplierId = String(formData.get("supplierId") ?? "");
  if (!id || !supplierId) throw new Error("Datos invalidos.");

  await prisma.$transaction(async (tx) => {
    await quitarEgresosDePagos(tx, { user, supplierPaymentIds: [id] });
    await tx.supplierPayment.deleteMany({
      where: { id, sucursalId: user.sucursalId, supplierId, folio: null, expenseId: null },
    });
  });

  revalidatePath(`/payments/${supplierId}`);
  revalidatePath("/payments");
  revalidatePath("/accounts");
  return {};
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo eliminar el abono." };
  }
}
