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
import { formatBonificacionFolio } from "@/lib/bonificaciones/folio";
import { anotarEnBitacora } from "@/lib/bonificaciones/bitacora";
import { leerEvidencia } from "@/lib/bonificaciones/evidencia";
import { formatMoney } from "@/lib/format";

/**
 * Registrar una bonificacion.
 *
 * Es deliberadamente mas corta que createPurchase y no es por descuido: una bonificacion no
 * cuadra contra una factura, no acredita un pedido, no aprende asociaciones de proveedor y no
 * recostea el producto. Todo eso es lo que hace larga a la de compras, y nada de eso aplica
 * aqui. Lo unico que esta accion promete es meter mercancia al almacen y dejar dicho quien.
 */

export type RenglonDeBonificacion = {
  productId: string;
  /** A que almacen entra ESTE renglon. Lo valida el servidor contra los de la sucursal. */
  warehouseId?: string;
  presentationLabel: string;
  presentationQty: string;
  presentationUnit: string;
  /**
   * Lo que vale una unidad BASE del producto. Llega prellenado con el ultimo costo registrado
   * (ver getSucursalProductCosts) y se puede corregir. Puede ser cero: un producto que nunca se
   * ha comprado no tiene de donde sacar un costo, y ahi la bonificacion se queda sin valor
   * asignado en vez de inventarle uno.
   */
  unitCost: string;
  comment?: string;
};

function parseUnit(value: unknown): UnitValue {
  if (typeof value === "string" && (UNITS as readonly string[]).includes(value)) {
    return value as UnitValue;
  }
  throw new Error("Unidad invalida.");
}

export async function createBonificacion(
  _prevState: { error?: string } | undefined,
  formData: FormData,
): Promise<{ error?: string }> {
  try {
    const user = await requireSucursalContext();

    const dateRaw = String(formData.get("date") ?? "");
    const supplierIdRaw = String(formData.get("supplierId") ?? "").trim();
    const supplierId = supplierIdRaw || null;
    const invoiceFolioInput = String(formData.get("invoiceFolio") ?? "").trim().slice(0, 60);
    const rowsRaw = String(formData.get("rows") ?? "[]");

    if (!dateRaw) throw new Error("Indica la fecha de la bonificacion.");
    await exigirPeriodoAbierto(user.sucursalId, dateRaw, "La bonificacion");

    const evidencia = await leerEvidencia(formData.get("evidencia"));
    if (evidencia.error) throw new Error(evidencia.error);

    let rows: RenglonDeBonificacion[];
    try {
      rows = JSON.parse(rowsRaw);
    } catch {
      throw new Error("Datos de la bonificacion invalidos.");
    }
    if (!Array.isArray(rows) || rows.length === 0) {
      throw new Error("Agrega al menos un producto.");
    }

    if (supplierId) {
      const supplier = await prisma.supplier.findFirst({
        where: { id: supplierId, organizationId: user.organizationId },
      });
      if (!supplier) throw new Error("Proveedor no encontrado.");
    }

    const productIds = [...new Set(rows.map((r) => r.productId))];
    const products = await prisma.product.findMany({
      where: { id: { in: productIds }, organizationId: user.organizationId },
      select: { id: true, name: true, baseUnit: true },
    });
    const productById = new Map(products.map((p) => [p.id, p]));

    const date = new Date(dateRaw);

    // El almacen es del RENGLON, igual que en una compra: un mismo papel puede traer el refresco
    // de la barra y la harina de la panaderia. Se resuelven todos de un golpe para no consultar
    // la lista de almacenes una vez por renglon, y cada id se valida contra los de esta sucursal
    // y contra los que esta persona tiene marcados.
    const almacenes = await almacenesAlGuardarRenglones(
      user.organizationId,
      user.sucursalId,
      rows.map((r) => r.warehouseId ?? null),
      undefined,
      almacenesVisibles(user),
    );
    if (almacenes.error) throw new Error(almacenes.error);
    const warehouseIds = almacenes.warehouseIds ?? rows.map(() => null);

    const toCreate = rows.map((row, index) => {
      const product = productById.get(row.productId);
      if (!product) throw new Error(`Selecciona un producto valido (fila ${index + 1}).`);

      const presentationQty = new Decimal(row.presentationQty || "0");
      if (presentationQty.lte(0)) {
        throw new Error(`La cantidad de "${product.name}" debe ser mayor a cero.`);
      }
      const presentationUnit = parseUnit(row.presentationUnit);

      const unitCost = new Decimal(row.unitCost || "0");
      if (unitCost.lt(0)) {
        throw new Error(`El precio de "${product.name}" no puede ser negativo.`);
      }

      // Lo que vale lo regalado: el costo por unidad base por lo que entro, en unidades base. Se
      // usa la unidad base y no la presentacion porque el costo que se teclea --y el que trae
      // prellenado-- es por unidad base, que es como lo guarda el resto de la app.
      let qtyEnBase: Decimal;
      try {
        qtyEnBase = convertQty(presentationQty, presentationUnit, product.baseUnit as UnitValue);
      } catch {
        throw new Error(
          `La cantidad de "${product.name}" esta en una unidad que no se puede convertir a ${UNIT_LABELS[product.baseUnit as UnitValue]}.`,
        );
      }
      const totalPrice = unitCost.times(qtyEnBase);

      const presentationLabel =
        row.presentationLabel.trim() ||
        `${presentationQty.toNumber().toLocaleString("es-MX", { maximumFractionDigits: 2 })} ${UNIT_LABELS[presentationUnit]}`;

      return {
        organizationId: user.organizationId,
        sucursalId: user.sucursalId,
        productId: product.id,
        warehouseId: warehouseIds[index] ?? null,
        date,
        presentationLabel,
        presentationQty: presentationQty.toString(),
        presentationUnit,
        totalPrice: totalPrice.toDecimalPlaces(6).toString(),
        computedUnitCost: unitCost.toDecimalPlaces(6).toString(),
        supplierId,
        comment: (row.comment ?? "").trim().slice(0, 500) || null,
        createdByUserId: user.id,
      };
    });

    let folioAsignado = 0;

    await prisma.$transaction(async (tx) => {
      // Todos los renglones de este envio comparten folio, sin importar cuantos productos traiga.
      const org = await tx.organization.update({
        where: { id: user.organizationId },
        data: { nextBonificacionFolio: { increment: 1 } },
        select: { nextBonificacionFolio: true },
      });
      const folio = org.nextBonificacionFolio - 1;
      folioAsignado = folio;
      // Si no capturaron el folio del papel del proveedor, se guarda el interno (BON-0007) para
      // que la bonificacion siempre sea localizable por folio desde el buscador.
      const invoiceFolio = invoiceFolioInput || formatBonificacionFolio(folio);
      await tx.bonificacion.createMany({
        data: toCreate.map((entry) => ({ ...entry, folio, invoiceFolio })),
      });

      // Dentro de la transaccion: una entrada de mercancia que nadie pago no puede quedar sin su
      // "quien la registro". Es justo el renglon que nadie podria explicar despues.
      const total = toCreate.reduce((suma, fila) => suma.plus(fila.totalPrice), new Decimal(0));
      await anotarEnBitacora(tx, {
        organizationId: user.organizationId,
        sucursalId: user.sucursalId,
        folio,
        type: "REGISTRADA",
        message:
          `Registro la bonificacion: ${rows.length} ${rows.length === 1 ? "renglon" : "renglones"}` +
          ` por un valor de ${formatMoney(total.toNumber())}.`,
        createdByUserId: user.id,
      });
    });

    // La evidencia va fuera de la transaccion a proposito. Esa transaccion incrementa el folio de
    // la organizacion, asi que mientras este abierta nadie mas puede guardar una bonificacion:
    // meterle ahi un archivo de megas haria esperar a las demas sucursales. Y si el archivo
    // falla, la bonificacion ya quedo bien, que es lo que importa; devolver "no se pudo
    // registrar" cuando si se registro manda a capturarla otra vez y la deja duplicada.
    if (evidencia.evidencia) {
      try {
        await prisma.bonificacionDocument.create({
          data: {
            organizationId: user.organizationId,
            sucursalId: user.sucursalId,
            folio: folioAsignado,
            mimeType: evidencia.evidencia.mimeType,
            nombre: evidencia.evidencia.nombre,
            contenido: evidencia.evidencia.contenido,
            createdByUserId: user.id,
          },
        });
      } catch (error) {
        console.error("No se pudo archivar la evidencia de la bonificacion:", error);
      }
    }
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : "No se pudo registrar la bonificacion.",
    };
  }

  revalidatePath("/bonificaciones");
  revalidatePath("/existencias");
  redirect("/bonificaciones");
}
