"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import Decimal from "decimal.js";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { exigirPeriodoAbierto } from "@/lib/cierres";
import { convertQty, UNITS, UNIT_LABELS, type UnitValue } from "@/lib/units";
import { almacenesAlGuardarRenglones } from "@/lib/almacenes/captura";
import { almacenesVisibles } from "@/lib/almacenes/permiso";
import { formatNotaDeCreditoFolio } from "@/lib/notas-de-credito/folio";
import { creditoDeLaNota } from "@/lib/notas-de-credito/credito";
import { anotarEnBitacora } from "@/lib/notas-de-credito/bitacora";
import { leerEvidencia } from "@/lib/evidencia";
import { formatMoney } from "@/lib/format";

/**
 * Registrar una nota de credito del proveedor.
 *
 * Es el espejo de una compra: aquella mete mercancia y genera deuda, esta la saca y la baja.
 * Dos clases, y la diferencia importa:
 *
 *   DEVOLUCION: volvio mercancia. Sale del inventario y baja la deuda.
 *   DESCUENTO:  no volvio nada, el proveedor nada mas facturo de menos. El inventario NO se
 *               toca; solo baja la deuda.
 *
 * El dinero se elige al capturar. Por omision la nota baja lo que se le debe al proveedor y no
 * se mueve un peso de la caja. Si el proveedor de verdad regreso el dinero, se elige cuenta y
 * entonces --y solo entonces-- se crea el ingreso.
 */

export type RenglonDeNotaDeCredito = {
  /** Vacio solo en un DESCUENTO global, que no es de un producto en particular. */
  productId?: string;
  /** De que almacen sale ESTE renglon. Lo valida el servidor contra los de la sucursal. */
  warehouseId?: string;
  presentationLabel?: string;
  /** En unidades base. Vacio en un descuento: ahi no se movio mercancia. */
  presentationQty?: string;
  presentationUnit?: string;
  /** Lo acreditado SIN IVA. En una devolucion se calcula de cantidad x precio. */
  amount: string;
  /** Por unidad base, solo informativo: de aqui salio el monto. */
  unitCost?: string;
  ivaRate?: string;
  iepsRate?: string;
  comment?: string;
};

function parseUnit(value: unknown): UnitValue {
  if (typeof value === "string" && (UNITS as readonly string[]).includes(value)) {
    return value as UnitValue;
  }
  throw new Error("Unidad invalida.");
}

function parseTasa(value: string | undefined, fallback: { toString(): string }, label: string) {
  // Ausente y vacio no son lo mismo, igual que en compras: ausente es un payload que no trae el
  // campo y ahi vale mas el catalogo; vacio es que alguien borro el numero en pantalla, y eso
  // quiere decir que ese renglon no causa el impuesto.
  if (value === undefined) return fallback.toString();
  if (String(value).trim() === "") return "0";
  const rate = new Decimal(String(value));
  if (rate.lt(0) || rate.gt(100)) throw new Error(`La tasa de ${label} debe ir de 0% a 100%.`);
  return rate.toString();
}

export async function createNotaDeCredito(
  _prevState: { error?: string } | undefined,
  formData: FormData,
): Promise<{ error?: string }> {
  try {
    const user = await requireSucursalContext();

    const dateRaw = String(formData.get("date") ?? "");
    const tipoRaw = String(formData.get("tipo") ?? "");
    const supplierId = String(formData.get("supplierId") ?? "").trim();
    const invoiceFolioInput = String(formData.get("invoiceFolio") ?? "").trim().slice(0, 60);
    const purchaseFolioRaw = String(formData.get("purchaseFolio") ?? "").trim();
    const comentario = String(formData.get("comment") ?? "").trim().slice(0, 500);
    const accountId = String(formData.get("accountId") ?? "").trim();
    const rowsRaw = String(formData.get("rows") ?? "[]");

    if (tipoRaw !== "DEVOLUCION" && tipoRaw !== "DESCUENTO") {
      throw new Error("Di si es devolucion de mercancia o descuento sobre la factura.");
    }
    const tipo = tipoRaw;

    if (!dateRaw) throw new Error("Indica la fecha de la nota de credito.");
    await exigirPeriodoAbierto(user.sucursalId, dateRaw, "La nota de credito");

    // El proveedor es obligatorio, al reves que en una bonificacion. Una nota de credito es un
    // documento de alguien: sin proveedor no hay deuda que bajar y el registro no significa nada.
    if (!supplierId) throw new Error("Escoge al proveedor que expidio la nota de credito.");
    const supplier = await prisma.supplier.findFirst({
      where: { id: supplierId, organizationId: user.organizationId },
      select: { id: true, name: true },
    });
    if (!supplier) throw new Error("Proveedor no encontrado.");

    const evidencia = await leerEvidencia(formData.get("evidencia"));
    if (evidencia.error) throw new Error(evidencia.error);

    let rows: RenglonDeNotaDeCredito[];
    try {
      rows = JSON.parse(rowsRaw);
    } catch {
      throw new Error("Datos de la nota de credito invalidos.");
    }
    if (!Array.isArray(rows) || rows.length === 0) {
      throw new Error("Agrega al menos un renglon.");
    }

    // El folio de la compra que se acredita, si se dijo cual. Se valida que exista en esta
    // sucursal Y que sea de este proveedor: acreditar el folio de otro proveedor le bajaria el
    // total a un documento que no tiene nada que ver, y eso no se nota hasta el corte.
    let purchaseFolio: number | null = null;
    if (purchaseFolioRaw) {
      const numero = Number(purchaseFolioRaw.replace(/^COM-?0*/i, "").replace(/^0+/, ""));
      if (!Number.isInteger(numero) || numero <= 0) {
        throw new Error("El folio de la compra no se entiende. Teclea solo el numero.");
      }
      const existe = await prisma.purchase.findFirst({
        where: { sucursalId: user.sucursalId, folio: numero },
        select: { supplierId: true },
      });
      if (!existe) throw new Error(`No hay una compra con folio ${numero} en esta sucursal.`);
      if (existe.supplierId !== supplierId) {
        throw new Error(
          `La compra ${numero} no es de ${supplier.name}. Revisa el folio: acreditarsela a otro ` +
            "proveedor le bajaria el saldo al que no es.",
        );
      }
      purchaseFolio = numero;
    }

    const productIds = [...new Set(rows.map((r) => r.productId).filter(Boolean))] as string[];
    const products = await prisma.product.findMany({
      where: { id: { in: productIds }, organizationId: user.organizationId },
      select: { id: true, name: true, baseUnit: true, ivaRate: true, iepsRate: true },
    });
    const productById = new Map(products.map((p) => [p.id, p]));

    // La cuenta por la que entraria el dinero, solo si el proveedor lo regreso de verdad.
    let cuenta: { id: string; name: string } | null = null;
    if (accountId) {
      cuenta = await prisma.account.findFirst({
        where: { id: accountId, organizationId: user.organizationId, isActive: true },
        select: { id: true, name: true },
      });
      if (!cuenta) throw new Error("Cuenta no encontrada.");
    }

    const date = new Date(dateRaw);

    // El almacen es del RENGLON, igual que en una compra: un mismo papel puede devolver el
    // refresco de la barra y la harina de la panaderia.
    const almacenes = await almacenesAlGuardarRenglones(
      user.organizationId,
      user.sucursalId,
      rows.map((r) => r.warehouseId ?? null),
      undefined,
      almacenesVisibles(user),
    );
    if (almacenes.error) throw new Error(almacenes.error);
    const warehouseIds = almacenes.warehouseIds ?? rows.map(() => null);

    const items = rows.map((row, index) => {
      const product = row.productId ? productById.get(row.productId) : undefined;
      if (row.productId && !product) {
        throw new Error(`Selecciona un producto valido (fila ${index + 1}).`);
      }
      // Una devolucion SIEMPRE dice que producto volvio: sin eso no hay nada que descontar del
      // inventario y la nota mentiria sobre lo que hace. Un descuento puede ser global.
      if (tipo === "DEVOLUCION" && !product) {
        throw new Error(
          `Dime que producto se devolvio (fila ${index + 1}). Si no volvio mercancia, la nota es ` +
            "un descuento, no una devolucion.",
        );
      }

      const amount = new Decimal(row.amount || "0");
      if (amount.lte(0)) {
        throw new Error(
          `El monto de la fila ${index + 1} debe ser mayor a cero: una nota de credito que no ` +
            "acredita nada no tiene por que existir.",
        );
      }

      let presentationQty: Decimal | null = null;
      let presentationUnit: UnitValue | null = null;
      if (tipo === "DEVOLUCION") {
        presentationQty = new Decimal(row.presentationQty || "0");
        if (presentationQty.lte(0)) {
          throw new Error(`La cantidad de "${product!.name}" debe ser mayor a cero.`);
        }
        presentationUnit = parseUnit(row.presentationUnit);
        // Que de verdad se pueda convertir a la unidad base: si no, el Kardex la descartaria en
        // silencio y la mercancia se quedaria en el inventario para siempre.
        try {
          convertQty(presentationQty, presentationUnit, product!.baseUnit as UnitValue);
        } catch {
          throw new Error(
            `La cantidad de "${product!.name}" esta en una unidad que no se puede convertir a ${UNIT_LABELS[product!.baseUnit as UnitValue]}.`,
          );
        }
      }

      const etiqueta =
        (row.presentationLabel ?? "").trim() ||
        (presentationQty && presentationUnit
          ? `${presentationQty.toNumber().toLocaleString("es-MX", { maximumFractionDigits: 2 })} ${UNIT_LABELS[presentationUnit]}`
          : null);

      return {
        warehouseId: warehouseIds[index] ?? null,
        productId: product?.id ?? null,
        presentationLabel: etiqueta,
        presentationQty: presentationQty ? presentationQty.toString() : null,
        presentationUnit,
        amount: amount.toDecimalPlaces(6).toString(),
        computedUnitCost: new Decimal(row.unitCost || "0").toDecimalPlaces(6).toString(),
        ivaRate: parseTasa(row.ivaRate, product?.ivaRate ?? "0", "IVA"),
        iepsRate: parseTasa(row.iepsRate, product?.iepsRate ?? "0", "IEPS"),
        comment: (row.comment ?? "").trim().slice(0, 500) || null,
        sortOrder: index,
      };
    });

    const credito = creditoDeLaNota(items);
    let folioAsignado = 0;
    let notaId = "";

    await prisma.$transaction(async (tx) => {
      const org = await tx.organization.update({
        where: { id: user.organizationId },
        data: { nextNotaDeCreditoFolio: { increment: 1 } },
        select: { nextNotaDeCreditoFolio: true },
      });
      const folio = org.nextNotaDeCreditoFolio - 1;
      folioAsignado = folio;

      const nota = await tx.notaDeCredito.create({
        data: {
          organizationId: user.organizationId,
          sucursalId: user.sucursalId,
          folio,
          tipo,
          date,
          supplierId,
          purchaseFolio,
          // Si no capturaron el folio del papel, se guarda el interno (NC-0007) para que la nota
          // siempre sea localizable por folio desde el buscador.
          invoiceFolio: invoiceFolioInput || formatNotaDeCreditoFolio(folio),
          comment: comentario || null,
          createdByUserId: user.id,
          items: { create: items },
        },
        select: { id: true },
      });
      notaId = nota.id;

      // El dinero, solo si se eligio cuenta. Sin cuenta la nota se queda como saldo a favor y
      // la pantalla de Pagos ya la resta: inventar aqui un ingreso diria que entro dinero que
      // sigue en poder del proveedor.
      if (cuenta) {
        await tx.accountMovement.create({
          data: {
            organizationId: user.organizationId,
            sucursalId: user.sucursalId,
            accountId: cuenta.id,
            date,
            direction: "INGRESO",
            amount: new Decimal(credito).toDecimalPlaces(2).toString(),
            origin: "NOTA_DE_CREDITO",
            concept: `Nota de credito ${formatNotaDeCreditoFolio(folio)} de ${supplier.name}`,
            notaDeCreditoId: nota.id,
            createdByUserId: user.id,
          },
        });
      }

      await anotarEnBitacora(tx, {
        notaId: nota.id,
        type: "REGISTRADA",
        message:
          `Registro la nota de credito de ${supplier.name}: ` +
          `${tipo === "DEVOLUCION" ? "devolucion de mercancia" : "descuento sobre factura"}, ` +
          `${items.length} ${items.length === 1 ? "renglon" : "renglones"} ` +
          `por ${formatMoney(credito)}` +
          (purchaseFolio ? `, contra la compra ${purchaseFolio}` : "") +
          (cuenta ? `. El proveedor regreso el dinero a ${cuenta.name}.` : "."),
        createdByUserId: user.id,
      });
    });

    // La evidencia va fuera de la transaccion a proposito. Esa transaccion incrementa el folio de
    // la organizacion, asi que mientras este abierta nadie mas puede guardar una nota: meterle
    // ahi un archivo de megas haria esperar a las demas sucursales. Y si el archivo falla, la
    // nota ya quedo bien; devolver "no se pudo registrar" cuando si se registro manda a
    // capturarla otra vez y la deja duplicada.
    if (evidencia.evidencia && notaId) {
      try {
        await prisma.notaDeCreditoDocument.create({
          data: {
            notaId,
            fileName: evidencia.evidencia.nombre ?? "evidencia",
            mimeType: evidencia.evidencia.mimeType,
            size: evidencia.evidencia.contenido.byteLength,
            data: evidencia.evidencia.contenido,
            uploadedById: user.id,
          },
        });
      } catch (error) {
        console.error("No se pudo archivar la evidencia de la nota de credito:", error);
      }
    }

    void folioAsignado;
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : "No se pudo registrar la nota de credito.",
    };
  }

  revalidatePath("/notas-de-credito");
  revalidatePath("/existencias");
  revalidatePath("/payments");
  redirect("/notas-de-credito");
}
