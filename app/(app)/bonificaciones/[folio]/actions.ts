"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import Decimal from "decimal.js";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { revisarPeriodoAbierto } from "@/lib/cierres";
import { convertQty, UNITS, UNIT_LABELS, type UnitValue } from "@/lib/units";
import { almacenAlGuardar } from "@/lib/almacenes/captura";
import { almacenesVisibles } from "@/lib/almacenes/permiso";
import { anotarEnBitacora } from "@/lib/bonificaciones/bitacora";
import { describirCambios, fechaDeCompra } from "@/lib/purchases/bitacora";
import { formatBonificacionFolio } from "@/lib/bonificaciones/folio";
import { leerEvidencia } from "@/lib/bonificaciones/evidencia";
import { formatMoney } from "@/lib/format";

/**
 * Lo que se le puede hacer a una bonificacion ya registrada: corregirla, agregarle productos,
 * quitarle productos, borrarla entera y guardarle el papel.
 *
 * Todas devuelven `{ error }` en vez de tronar (ver AvisoDeError) y todas anotan en la bitacora
 * ANTES de contestar: esto mueve existencia, y una correccion anonima sobre mercancia que nadie
 * pago es justo la que no se puede explicar despues.
 *
 * Y todas revisan el cierre de periodo por las DOS fechas cuando la fecha cambia: la vieja,
 * porque el movimiento esta hoy en ese periodo, y la nueva, porque ahi es a donde se iria. Con
 * revisar una sola, un periodo cerrado se podria mover por la puerta de atras.
 */

type Resultado = { error?: string };

function parseUnit(value: unknown): UnitValue | null {
  return typeof value === "string" && (UNITS as readonly string[]).includes(value)
    ? (value as UnitValue)
    : null;
}

function refrescar(folio: number) {
  revalidatePath("/bonificaciones");
  revalidatePath(`/bonificaciones/${folio}`);
  revalidatePath("/existencias");
  revalidatePath("/kardex");
  revalidatePath("/audit");
}

/** El renglon, ya comprobado que es de esta sucursal. */
async function renglonPropio(bonificacionId: string, sucursalId: string) {
  return prisma.bonificacion.findFirst({
    where: { id: bonificacionId, sucursalId },
    include: { product: { select: { name: true, baseUnit: true } } },
  });
}

/**
 * Cuanto vale un renglon: el precio por unidad base por lo que entro, en unidades base.
 *
 * La cantidad que llega del formulario ya viene en la unidad base (ver BonificacionForm), asi
 * que la conversion es la identidad en la practica. Se hace de todos modos porque un renglon
 * guardado desde otra via podria traer otra unidad, y una multiplicacion con unidades revueltas
 * no da un error: da un numero que parece bueno.
 */
function valuar(
  presentationQty: Decimal,
  presentationUnit: UnitValue,
  baseUnit: UnitValue,
  unitCost: Decimal,
): { error?: string; totalPrice?: Decimal } {
  let qtyEnBase: Decimal;
  try {
    qtyEnBase = convertQty(presentationQty, presentationUnit, baseUnit);
  } catch {
    return {
      error: `La cantidad esta en una unidad que no se puede convertir a ${UNIT_LABELS[baseUnit]}.`,
    };
  }
  return { totalPrice: unitCost.times(qtyEnBase) };
}

// --- Los datos de arriba: fecha, proveedor, folio del papel -----------------------------------

export async function updateBonificacionHeader(
  folio: number,
  formData: FormData,
): Promise<Resultado> {
  const user = await requireSucursalContext();

  const renglones = await prisma.bonificacion.findMany({
    where: { sucursalId: user.sucursalId, folio },
    select: { id: true, date: true, supplierId: true, invoiceFolio: true },
  });
  if (renglones.length === 0) return { error: "Esa bonificacion ya no existe." };

  const dateRaw = String(formData.get("date") ?? "").trim();
  if (!dateRaw) return { error: "Indica la fecha." };
  const supplierIdRaw = String(formData.get("supplierId") ?? "").trim();
  const supplierId = supplierIdRaw || null;
  const invoiceFolio =
    String(formData.get("invoiceFolio") ?? "").trim().slice(0, 60) ||
    formatBonificacionFolio(folio);

  const fechaVieja = renglones[0].date;
  const fechaNueva = new Date(dateRaw);
  const problema = await revisarPeriodoAbierto(
    user.sucursalId,
    [fechaVieja, fechaNueva],
    "La bonificacion",
  );
  if (problema) return { error: problema };

  if (supplierId) {
    const proveedor = await prisma.supplier.findFirst({
      where: { id: supplierId, organizationId: user.organizationId },
      select: { id: true },
    });
    if (!proveedor) return { error: "Proveedor no encontrado." };
  }

  const nombreDe = async (id: string | null) => {
    if (!id) return "sin proveedor";
    const s = await prisma.supplier.findUnique({ where: { id }, select: { name: true } });
    return s?.name ?? "sin proveedor";
  };
  const cambios = describirCambios([
    { campo: "Fecha", antes: fechaDeCompra(fechaVieja), despues: fechaDeCompra(fechaNueva) },
    {
      campo: "Proveedor",
      antes: await nombreDe(renglones[0].supplierId),
      despues: await nombreDe(supplierId),
    },
    {
      campo: "Folio del papel",
      antes: renglones[0].invoiceFolio ?? "",
      despues: invoiceFolio,
    },
  ]);
  if (!cambios) return {};

  await prisma.$transaction(async (tx) => {
    await tx.bonificacion.updateMany({
      where: { sucursalId: user.sucursalId, folio },
      data: { date: fechaNueva, supplierId, invoiceFolio },
    });
    await anotarEnBitacora(tx, {
      organizationId: user.organizationId,
      sucursalId: user.sucursalId,
      folio,
      type: "DATOS_EDITADOS",
      message: `Edito los datos de la bonificacion. ${cambios}`,
      createdByUserId: user.id,
    });
  });

  refrescar(folio);
  return {};
}

// --- Un renglon ------------------------------------------------------------------------------

export async function updateBonificacionItem(id: string, formData: FormData): Promise<Resultado> {
  const user = await requireSucursalContext();

  const renglon = await renglonPropio(id, user.sucursalId);
  if (!renglon) return { error: "Ese renglon ya no existe." };

  const problema = await revisarPeriodoAbierto(user.sucursalId, renglon.date, "La bonificacion");
  if (problema) return { error: problema };

  const qty = new Decimal(String(formData.get("presentationQty") ?? "0") || "0");
  if (qty.lte(0)) return { error: "La cantidad debe ser mayor a cero." };

  const unit = parseUnit(formData.get("presentationUnit")) ?? (renglon.presentationUnit as UnitValue);

  const unitCost = new Decimal(String(formData.get("unitCost") ?? "0") || "0");
  if (unitCost.lt(0)) return { error: "El precio no puede ser negativo." };

  const almacen = await almacenAlGuardar(
    user.organizationId,
    user.sucursalId,
    String(formData.get("warehouseId") ?? "") || renglon.warehouseId,
    undefined,
    almacenesVisibles(user),
  );
  if (almacen.error) return { error: almacen.error };

  const valuado = valuar(qty, unit, renglon.product.baseUnit as UnitValue, unitCost);
  if (valuado.error) return { error: valuado.error };

  const presentationLabel =
    String(formData.get("presentationLabel") ?? "").trim().slice(0, 200) ||
    `${qty.toNumber().toLocaleString("es-MX", { maximumFractionDigits: 2 })} ${UNIT_LABELS[unit]}`;
  const comment = String(formData.get("comment") ?? "").trim().slice(0, 500) || null;

  const almacenAnterior = renglon.warehouseId
    ? await prisma.warehouse.findUnique({
        where: { id: renglon.warehouseId },
        select: { name: true },
      })
    : null;
  const almacenNuevo = almacen.warehouseId
    ? await prisma.warehouse.findUnique({
        where: { id: almacen.warehouseId },
        select: { name: true },
      })
    : null;

  const cambios = describirCambios([
    {
      campo: "Cantidad",
      antes: `${renglon.presentationQty} ${UNIT_LABELS[renglon.presentationUnit as UnitValue]}`,
      despues: `${qty.toString()} ${UNIT_LABELS[unit]}`,
    },
    {
      campo: "Precio unitario",
      antes: formatMoney(Number(renglon.computedUnitCost)),
      despues: formatMoney(unitCost.toNumber()),
    },
    {
      campo: "Valor",
      antes: formatMoney(Number(renglon.totalPrice)),
      despues: formatMoney(valuado.totalPrice!.toNumber()),
    },
    {
      campo: "Almacen",
      antes: almacenAnterior?.name ?? "sin almacen",
      despues: almacenNuevo?.name ?? "sin almacen",
    },
    { campo: "Comentario", antes: renglon.comment ?? "", despues: comment ?? "" },
  ]);
  if (!cambios) return {};

  await prisma.$transaction(async (tx) => {
    await tx.bonificacion.update({
      where: { id },
      data: {
        presentationQty: qty.toString(),
        presentationUnit: unit,
        presentationLabel,
        computedUnitCost: unitCost.toDecimalPlaces(6).toString(),
        totalPrice: valuado.totalPrice!.toDecimalPlaces(6).toString(),
        warehouseId: almacen.warehouseId ?? null,
        comment,
      },
    });
    await anotarEnBitacora(tx, {
      organizationId: user.organizationId,
      sucursalId: user.sucursalId,
      folio: renglon.folio,
      type: "RENGLON_EDITADO",
      message: `Edito el renglon de ${renglon.product.name}. ${cambios}`,
      createdByUserId: user.id,
    });
  });

  refrescar(renglon.folio);
  return {};
}

export async function addBonificacionItem(folio: number, formData: FormData): Promise<Resultado> {
  const user = await requireSucursalContext();

  const hermanos = await prisma.bonificacion.findMany({
    where: { sucursalId: user.sucursalId, folio },
    select: { date: true, supplierId: true, invoiceFolio: true },
    take: 1,
  });
  if (hermanos.length === 0) return { error: "Esa bonificacion ya no existe." };

  const problema = await revisarPeriodoAbierto(user.sucursalId, hermanos[0].date, "La bonificacion");
  if (problema) return { error: problema };

  const productId = String(formData.get("productId") ?? "").trim();
  const product = await prisma.product.findFirst({
    where: { id: productId, organizationId: user.organizationId },
    select: { id: true, name: true, baseUnit: true },
  });
  if (!product) return { error: "Selecciona un producto valido." };

  const qty = new Decimal(String(formData.get("presentationQty") ?? "0") || "0");
  if (qty.lte(0)) return { error: "La cantidad debe ser mayor a cero." };
  const unit = parseUnit(formData.get("presentationUnit")) ?? (product.baseUnit as UnitValue);

  const unitCost = new Decimal(String(formData.get("unitCost") ?? "0") || "0");
  if (unitCost.lt(0)) return { error: "El precio no puede ser negativo." };

  const almacen = await almacenAlGuardar(
    user.organizationId,
    user.sucursalId,
    String(formData.get("warehouseId") ?? ""),
    undefined,
    almacenesVisibles(user),
  );
  if (almacen.error) return { error: almacen.error };

  const valuado = valuar(qty, unit, product.baseUnit as UnitValue, unitCost);
  if (valuado.error) return { error: valuado.error };

  const presentationLabel =
    String(formData.get("presentationLabel") ?? "").trim().slice(0, 200) ||
    `${qty.toNumber().toLocaleString("es-MX", { maximumFractionDigits: 2 })} ${UNIT_LABELS[unit]}`;

  await prisma.$transaction(async (tx) => {
    await tx.bonificacion.create({
      data: {
        organizationId: user.organizationId,
        sucursalId: user.sucursalId,
        warehouseId: almacen.warehouseId ?? null,
        folio,
        productId: product.id,
        // La fecha, el proveedor y el folio del papel son del DOCUMENTO: se copian del renglon
        // que ya estaba. Preguntarlos otra vez dejaria dos renglones del mismo papel con fechas
        // distintas, y entonces el folio ya no identifica un documento.
        date: hermanos[0].date,
        supplierId: hermanos[0].supplierId,
        invoiceFolio: hermanos[0].invoiceFolio,
        presentationLabel,
        presentationQty: qty.toString(),
        presentationUnit: unit,
        computedUnitCost: unitCost.toDecimalPlaces(6).toString(),
        totalPrice: valuado.totalPrice!.toDecimalPlaces(6).toString(),
        comment: String(formData.get("comment") ?? "").trim().slice(0, 500) || null,
        createdByUserId: user.id,
      },
    });
    await anotarEnBitacora(tx, {
      organizationId: user.organizationId,
      sucursalId: user.sucursalId,
      folio,
      type: "RENGLON_AGREGADO",
      message:
        `Agrego ${qty.toString()} ${UNIT_LABELS[unit]} de ${product.name} ` +
        `por ${formatMoney(valuado.totalPrice!.toNumber())}.`,
      createdByUserId: user.id,
    });
  });

  refrescar(folio);
  return {};
}

export async function deleteBonificacionItem(id: string): Promise<Resultado> {
  const user = await requireSucursalContext();

  const renglon = await renglonPropio(id, user.sucursalId);
  if (!renglon) return { error: "Ese renglon ya no existe." };

  const problema = await revisarPeriodoAbierto(user.sucursalId, renglon.date, "La bonificacion");
  if (problema) return { error: problema };

  await prisma.$transaction(async (tx) => {
    await tx.bonificacion.delete({ where: { id } });
    await anotarEnBitacora(tx, {
      organizationId: user.organizationId,
      sucursalId: user.sucursalId,
      folio: renglon.folio,
      type: "RENGLON_BORRADO",
      message:
        `Borro el renglon de ${renglon.product.name} ` +
        `(${renglon.presentationLabel}, ${formatMoney(Number(renglon.totalPrice))}).`,
      createdByUserId: user.id,
    });
  });

  refrescar(renglon.folio);
  return {};
}

// --- La bonificacion entera --------------------------------------------------------------------

export async function deleteBonificacion(folio: number): Promise<Resultado> {
  const user = await requireSucursalContext();

  const renglones = await prisma.bonificacion.findMany({
    where: { sucursalId: user.sucursalId, folio },
    select: { date: true, totalPrice: true },
  });
  if (renglones.length === 0) return { error: "Esa bonificacion ya no existe." };

  const problema = await revisarPeriodoAbierto(
    user.sucursalId,
    renglones.map((r) => r.date),
    "La bonificacion",
  );
  if (problema) return { error: problema };

  const total = renglones.reduce((suma, r) => suma + Number(r.totalPrice), 0);

  await prisma.$transaction(async (tx) => {
    await tx.bonificacion.deleteMany({ where: { sucursalId: user.sucursalId, folio } });
    // La bitacora NO se borra, y la evidencia tampoco: van por folio y no por llave foranea
    // justamente para esto. Borrar una entrada de mercancia que nadie pago es el movimiento que
    // mas falta hace poder explicar despues, asi que el folio sigue abriendo --ya sin renglones--
    // y enseniando quien la borro y cuando.
    await anotarEnBitacora(tx, {
      organizationId: user.organizationId,
      sucursalId: user.sucursalId,
      folio,
      type: "BORRADA",
      message:
        `Borro la bonificacion completa: ${renglones.length} ` +
        `${renglones.length === 1 ? "renglon" : "renglones"} por ${formatMoney(total)}. ` +
        `Esa mercancia dejo de sumar al inventario.`,
      createdByUserId: user.id,
    });
  });

  refrescar(folio);
  redirect("/bonificaciones");
}

// --- La evidencia -------------------------------------------------------------------------------

export async function agregarEvidencia(folio: number, formData: FormData): Promise<Resultado> {
  const user = await requireSucursalContext();

  const existe = await prisma.bonificacion.findFirst({
    where: { sucursalId: user.sucursalId, folio },
    select: { id: true },
  });
  if (!existe) return { error: "Esa bonificacion ya no existe." };

  const leida = await leerEvidencia(formData.get("evidencia"));
  if (leida.error) return { error: leida.error };
  if (!leida.evidencia) return { error: "Elige el archivo." };

  await prisma.bonificacionDocument.create({
    data: {
      organizationId: user.organizationId,
      sucursalId: user.sucursalId,
      folio,
      mimeType: leida.evidencia.mimeType,
      nombre: leida.evidencia.nombre,
      contenido: leida.evidencia.contenido,
      createdByUserId: user.id,
    },
  });

  // Sin anotar en la bitacora a proposito: adjuntar el papel no mueve ni un gramo de inventario
  // ni un peso, y el documento ya guarda quien lo subio y cuando. Una anotacion aqui nomas
  // ensuciaria la bitacora de lo que si cambia existencia.
  refrescar(folio);
  return {};
}

export async function borrarEvidencia(documentId: string): Promise<Resultado> {
  const user = await requireSucursalContext();

  const documento = await prisma.bonificacionDocument.findFirst({
    where: { id: documentId, organizationId: user.organizationId, sucursalId: user.sucursalId },
    select: { id: true, folio: true },
  });
  if (!documento) return { error: "Ese archivo ya no existe." };

  await prisma.bonificacionDocument.delete({ where: { id: documento.id } });
  refrescar(documento.folio);
  return {};
}
