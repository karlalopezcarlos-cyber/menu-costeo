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
import {
  anticiposDelProveedor,
  repartirEntreAnticipos,
  type Reparto,
} from "@/lib/payments/anticipos";
import { PAGAR_CON_ANTICIPO } from "@/lib/payments/origen-del-pago";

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

/**
 * De donde sale el dinero de un pago: de una cuenta, del saldo a favor, o de ningun lado.
 *
 * "De ningun lado" es valido y es lo de siempre: se registra que se pago sin decir con que.
 */
async function origenDelDinero(
  user: Awaited<ReturnType<typeof requireSucursalContext>>,
  supplierId: string,
  accountIdRaw: string | null,
) {
  if (accountIdRaw === PAGAR_CON_ANTICIPO) {
    const anticipos = await anticiposDelProveedor(user.sucursalId, supplierId);
    return { cuenta: null, anticipos } as const;
  }
  return { cuenta: await cuentaParaPagar(user, accountIdRaw), anticipos: null } as const;
}

/**
 * Convierte un monto en los pedazos de anticipo que lo cubren, o truena con un mensaje que dice
 * cuanto falta. Que truene y no que pague de menos: un abono silenciosamente mas chico de lo
 * que se pidio es peor que un error, porque nadie lo nota hasta que no cuadra el saldo.
 */
function repartoObligatorio(
  anticipos: Parameters<typeof repartirEntreAnticipos>[0],
  monto: Decimal,
): Reparto[] {
  const r = repartirEntreAnticipos(anticipos, monto);
  if ("falta" in r) {
    throw new Error(
      `El saldo a favor no alcanza: hay ${formatMoney(r.disponible.toNumber())} y se necesitan ` +
        `${formatMoney(monto.toNumber())}.`,
    );
  }
  return r.repartos;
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
    const { cuenta, anticipos } = await origenDelDinero(user, supplierId, accountId);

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
    // Pagando con saldo a favor el abono puede quedar partido entre dos anticipos, y entonces
    // salen dos renglones para el mismo documento. La pantalla ya sabe sumarlos.
    const pedazos: { monto: Decimal; advanceId: string | null }[] = anticipos
      ? repartoObligatorio(anticipos, amount).map((r) => ({ monto: r.monto, advanceId: r.advanceId }))
      : [{ monto: amount, advanceId: null }];

    await prisma.$transaction(async (tx) => {
      for (const pedazo of pedazos) {
        const pago = await tx.supplierPayment.create({
          data: {
            organizationId: user.organizationId,
            sucursalId: user.sucursalId,
            supplierId,
            ...destinoDelPago(doc),
            amount: pedazo.monto.toString(),
            paidDate,
            fromAdvanceId: pedazo.advanceId,
            createdByUserId: user.id,
          },
          select: { id: true },
        });
        // Solo el dinero nuevo mueve una cuenta. Repartir un anticipo no: ese egreso se
        // registro el dia que se entrego.
        if (cuenta) {
          await registrarEgresoDePago(tx, {
            user,
            cuenta,
            supplierPaymentId: pago.id,
            amount: pedazo.monto.toString(),
            date: paidDate,
            concept: `Pago a ${proveedor.name} (${saldo.etiqueta})`,
          });
        }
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
  const { cuenta, anticipos } = await origenDelDinero(user, supplierId, accountId);

  const saldos = await saldosDeDocumentos(user.sucursalId, supplierId, docs);
  const paidDate = new Date(`${paidDateRaw}T00:00:00.000Z`);
  const toCreate = saldos.filter((t) => t.remaining.gt(0));
  if (toCreate.length > 0) {
    // Con saldo a favor se reparte TODO de una vez antes de escribir nada. Si no alcanza para
    // los documentos marcados, truena aqui y no se guarda ninguno: liquidar tres de cinco y
    // callarlo dejaria a alguien creyendo que ya pago los cinco.
    const total = toCreate.reduce((t, x) => t.plus(x.remaining), new Decimal(0));
    const pendiente = anticipos ? repartoObligatorio(anticipos, total) : null;
    const porColocar = pendiente ? [...pendiente] : null;

    await prisma.$transaction(async (tx) => {
      for (const t of toCreate) {
        // Cada documento se va comiendo los pedazos de anticipo que le toquen, en orden.
        const pedazos: { monto: Decimal; advanceId: string | null }[] = [];
        if (porColocar) {
          let falta = t.remaining;
          while (falta.gt(0) && porColocar.length > 0) {
            const cabeza = porColocar[0];
            const toma = Decimal.min(cabeza.monto, falta);
            pedazos.push({ monto: toma, advanceId: cabeza.advanceId });
            falta = falta.minus(toma);
            if (cabeza.monto.minus(toma).lte(0)) porColocar.shift();
            else porColocar[0] = { ...cabeza, monto: cabeza.monto.minus(toma) };
          }
        } else {
          pedazos.push({ monto: t.remaining, advanceId: null });
        }

        for (const pedazo of pedazos) {
          const pago = await tx.supplierPayment.create({
            data: {
              organizationId: user.organizationId,
              sucursalId: user.sucursalId,
              supplierId,
              ...destinoDelPago(t.doc),
              amount: pedazo.monto.toString(),
              paidDate,
              fromAdvanceId: pedazo.advanceId,
              createdByUserId: user.id,
            },
            select: { id: true },
          });
          if (cuenta) {
            await registrarEgresoDePago(tx, {
              user,
              cuenta,
              supplierPaymentId: pago.id,
              amount: pedazo.monto.toString(),
              date: paidDate,
              concept: `Pago a ${proveedor.name} (${t.etiqueta})`,
            });
          }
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

/**
 * Registra un anticipo: dinero que se le entrega al proveedor antes de que exista el papel.
 *
 * Nace sin folio y sin gasto. Si se eligio cuenta, el dinero sale de ella HOY, porque de verdad
 * salio; lo que queda pendiente es a que factura se le va a asignar, y eso se hace despues
 * pagando con "Saldo a favor".
 */
export async function crearAnticipo(
  _prevState: { error?: string } | undefined,
  formData: FormData,
): Promise<{ error?: string }> {
  try {
    const user = await requireSucursalContext();
    const supplierId = String(formData.get("supplierId") ?? "");
    const amountRaw = String(formData.get("amount") ?? "");
    const paidDateRaw = String(formData.get("paidDate") ?? "");
    const accountId = String(formData.get("accountId") ?? "").trim() || null;
    const note = String(formData.get("note") ?? "").trim() || null;
    if (!supplierId || !paidDateRaw) throw new Error("Datos invalidos.");

    const proveedor = await requireSupplier(user.organizationId, supplierId);
    // Un anticipo no se puede pagar con otro anticipo: seria mover saldo de un lado al otro sin
    // que entre ni salga nada. El CHECK de la base tambien lo impide.
    if (accountId === PAGAR_CON_ANTICIPO) {
      throw new Error("Un anticipo no se puede pagar con el saldo a favor.");
    }
    const cuenta = await cuentaParaPagar(user, accountId);

    const amount = new Decimal(amountRaw || "0");
    if (amount.lte(0)) throw new Error("El anticipo debe ser mayor a cero.");

    const paidDate = new Date(`${paidDateRaw}T00:00:00.000Z`);
    await prisma.$transaction(async (tx) => {
      const pago = await tx.supplierPayment.create({
        data: {
          organizationId: user.organizationId,
          sucursalId: user.sucursalId,
          supplierId,
          amount: amount.toString(),
          paidDate,
          note,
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
          concept: `Anticipo a ${proveedor.name}`,
        });
      }
    });

    revalidatePath(`/payments/${supplierId}`);
    revalidatePath("/payments");
    revalidatePath("/accounts");
    return {};
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo registrar el anticipo." };
  }
}

/** Elimina un anticipo, siempre que no se haya repartido todavia. */
export async function deleteAdvancePayment(formData: FormData): Promise<{ error?: string }> {
  try {
  const user = await requireSucursalContext();
  const id = String(formData.get("id") ?? "");
  const supplierId = String(formData.get("supplierId") ?? "");
  if (!id || !supplierId) throw new Error("Datos invalidos.");

  // Borrar un anticipo que ya se repartio dejaria folios marcados como pagados sin con que. La
  // llave de la base tambien lo impide, pero ahi saldria un error que nadie entiende.
  const anticipos = await anticiposDelProveedor(user.sucursalId, supplierId);
  const esteAnticipo = anticipos.find((a) => a.id === id);
  if (esteAnticipo && esteAnticipo.aplicado.gt(0)) {
    throw new Error(
      `Este anticipo ya se uso para pagar ${formatMoney(esteAnticipo.aplicado.toNumber())}. ` +
        "Quita primero esos pagos de los folios donde se aplico.",
    );
  }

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
