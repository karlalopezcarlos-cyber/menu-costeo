"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import Decimal from "decimal.js";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { exigirPeriodoAbierto } from "@/lib/cierres";
import { applyYieldFactor, computeUnitCost, convertQty, UNITS, UNIT_LABELS, type UnitValue } from "@/lib/units";
import { recalcProductCurrentCost } from "@/lib/costing";
import { formatOrderFolio } from "@/lib/orders/folio";
import { formatPurchaseFolio } from "@/lib/purchases/folio";
import { anotarEnBitacora } from "@/lib/purchases/bitacora";
import { problemaDeCuadre } from "@/lib/compras/cuadre";
import { formatMoney } from "@/lib/format";
import { almacenesAlGuardarRenglones } from "@/lib/almacenes/captura";
import { almacenesVisibles } from "@/lib/almacenes/permiso";
import {
  guardarAsociaciones,
  leerAsociaciones,
  leerDocumentoDeCompra,
} from "@/lib/compras/extras-de-compra";

function parseUnit(value: unknown): UnitValue {
  if (typeof value === "string" && (UNITS as readonly string[]).includes(value)) {
    return value as UnitValue;
  }
  throw new Error("Unidad invalida.");
}

type PurchaseRowInput = {
  productId: string;
  /** A que almacen entra este renglon. Lo valida el servidor contra los de la sucursal. */
  warehouseId?: string;
  presentationLabel: string;
  presentationQty: string;
  presentationUnit: string;
  totalPrice: string;
  /** Tasas tal como se vieron en pantalla. Se pueden corregir renglon por renglon. */
  ivaRate?: string;
  iepsRate?: string;
};

/**
 * La tasa del renglon, con la del producto como respaldo.
 *
 * El formulario manda siempre las dos, pero una compra guardada por otra via (o un payload
 * viejo en una pestana que lleva rato abierta) puede no traerlas, y en ese caso vale mas la
 * del catalogo que un cero inventado.
 */
function parseRowTaxRate(
  value: string | undefined,
  fallback: { toString(): string },
  label: string,
): string {
  // Ausente y vacio no son lo mismo. Ausente es un payload que no trae el campo y ahi vale
  // mas el catalogo; vacio es que alguien borro el numero en pantalla, y eso quiere decir
  // que ese renglon no causa el impuesto.
  if (value === undefined) return fallback.toString();
  if (String(value).trim() === "") return "0";
  const rate = new Decimal(String(value));
  if (rate.lt(0) || rate.gt(100)) throw new Error(`La tasa de ${label} debe ir de 0% a 100%.`);
  return rate.toString();
}

export async function createPurchase(
  _prevState: { error?: string } | undefined,
  formData: FormData,
): Promise<{ error?: string }> {
  let purchaseOrderId: string | null = null;
  try {
    const user = await requireSucursalContext();

    const purchaseDateRaw = String(formData.get("purchaseDate") ?? "");
    const supplierIdRaw = String(formData.get("supplierId") ?? "").trim();
    const supplierId = supplierIdRaw || null;
    const invoiceFolioInput = String(formData.get("invoiceFolio") ?? "").trim().slice(0, 60);
    const rowsRaw = String(formData.get("rows") ?? "[]");
    purchaseOrderId = String(formData.get("purchaseOrderId") ?? "").trim() || null;

    // Extras de una compra subida (XML o foto). La captura a mano no los manda y aqui quedan
    // en nada: el camino de guardar es el mismo para las tres vias.
    const documento = await leerDocumentoDeCompra(
      formData.get("documento"),
      formData.get("documentoTipo"),
    );

    if (!purchaseDateRaw) throw new Error("Indica la fecha de compra.");
    await exigirPeriodoAbierto(user.sucursalId, purchaseDateRaw, "La compra");

    let rows: PurchaseRowInput[];
    try {
      rows = JSON.parse(rowsRaw);
    } catch {
      throw new Error("Datos de compra invalidos.");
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

    const purchaseOrder = purchaseOrderId
      ? await prisma.purchaseOrder.findFirst({
          where: { id: purchaseOrderId, sucursalId: user.sucursalId },
          include: { items: true },
        })
      : null;
    if (purchaseOrderId && !purchaseOrder) throw new Error("Pedido no encontrado.");

    const productIds = [...new Set(rows.map((r) => r.productId))];
    const asociaciones = leerAsociaciones(formData.get("asociaciones"), new Set(productIds));
    const products = await prisma.product.findMany({
      where: { id: { in: productIds }, organizationId: user.organizationId },
    });
    const productById = new Map(products.map((p) => [p.id, p]));

    const purchaseDate = new Date(purchaseDateRaw);

    // El almacen es del RENGLON: una sola nota puede meter la harina a la panaderia y el
    // refresco a la barra. Se resuelven los de toda la compra de un golpe para no consultar la
    // lista de almacenes una vez por renglon, y cada id se valida contra los de esta sucursal.
    const almacenes = await almacenesAlGuardarRenglones(
      user.organizationId,
      user.sucursalId,
      rows.map((r) => r.warehouseId ?? null),
      undefined,
      almacenesVisibles(user),
    );
    if (almacenes.error) throw new Error(almacenes.error);
    const warehouseIds = almacenes.warehouseIds ?? rows.map(() => null);

    // Cuando la compra referencia un pedido, sumamos aqui cuanto se recibio de cada producto (en
    // su unidad base) para acreditarlo al pedido despues de guardar la compra.
    const receivedByProduct = new Map<string, Decimal>();

    const toCreate = rows.map((row, index) => {
      const product = productById.get(row.productId);
      if (!product) throw new Error(`Selecciona un producto valido (fila ${index + 1}).`);

      const presentationQty = new Decimal(row.presentationQty || "0");
      if (presentationQty.lte(0)) {
        throw new Error(`La cantidad de "${product.name}" debe ser mayor a cero.`);
      }

      const presentationUnit = parseUnit(row.presentationUnit);

      // La presentacion ya no se escribe a mano: si el cliente no mando una (ej. captura libre sin
      // presentacion configurada), se genera un texto descriptivo a partir de la cantidad.
      const presentationLabel =
        row.presentationLabel.trim() ||
        `${presentationQty.toNumber().toLocaleString("es-MX", { maximumFractionDigits: 2 })} ${UNIT_LABELS[presentationUnit]}`;

      const totalPrice = new Decimal(row.totalPrice || "0");
      if (totalPrice.lte(0)) {
        throw new Error(`El precio de "${product.name}" debe ser mayor a cero.`);
      }

      const grossUnitCost = computeUnitCost(
        totalPrice,
        presentationQty,
        presentationUnit,
        product.baseUnit as UnitValue,
      );
      const computedUnitCost = applyYieldFactor(grossUnitCost, product.yieldPercentage);

      if (purchaseOrder) {
        const baseQty = convertQty(presentationQty, presentationUnit, product.baseUnit as UnitValue);
        const prev = receivedByProduct.get(product.id) ?? new Decimal(0);
        receivedByProduct.set(product.id, prev.plus(baseQty));
      }

      return {
        organizationId: user.organizationId,
        sucursalId: user.sucursalId,
        productId: product.id,
        warehouseId: warehouseIds[index] ?? null,
        purchaseDate,
        presentationLabel,
        presentationQty: presentationQty.toString(),
        presentationUnit,
        // A seis decimales, los que cabe la columna: lo tecleado trae IVA y el subtotal sale
        // de dividirlo, asi que casi siempre es un numero largo. Se redondea aqui y no en
        // Postgres para que lo guardado sea lo que la pantalla mostro.
        totalPrice: totalPrice.toDecimalPlaces(6).toString(),
        computedUnitCost: computedUnitCost.toString(),
        // Lo que se vio en pantalla, no lo que diga el catalogo manana: corregir despues la
        // tasa de un producto no puede cambiar lo que decia esta factura. Y si se corrigio el
        // renglon al capturar, manda esa, porque la factura es la factura.
        ivaRate: parseRowTaxRate(row.ivaRate, product.ivaRate, "IVA"),
        iepsRate: parseRowTaxRate(row.iepsRate, product.iepsRate, "IEPS"),
        supplierId,
        createdByUserId: user.id,
      };
    });

    // Si la compra viene de un pedido, siempre dejamos una nota con el folio de origen (para poder
    // rastrear el pedido desde Compras una vez que ya no aparece en el modulo de Pedidos), y le
    // agregamos el detalle de la diferencia cuando lo recibido no coincide con lo esperado.
    const noteByProduct = new Map<string, string>();
    if (purchaseOrder) {
      const folioLabel = formatOrderFolio(purchaseOrder.folio);
      const fmt = (d: Decimal, unit: UnitValue) =>
        `${d.toNumber().toLocaleString("es-MX", { maximumFractionDigits: 2 })} ${UNIT_LABELS[unit]}`;
      for (const item of purchaseOrder.items) {
        const actual = receivedByProduct.get(item.productId);
        if (!actual) continue;
        const product = productById.get(item.productId);
        if (!product) continue;
        const baseUnit = product.baseUnit as UnitValue;
        const priorReceived = new Decimal(item.receivedQuantity ?? 0);
        const expected = Decimal.max(new Decimal(item.quantity).minus(priorReceived), 0);
        if (actual.equals(expected)) {
          noteByProduct.set(item.productId, `Pedido ${folioLabel}.`);
          continue;
        }
        const diff = actual.minus(expected);
        const note = diff.isNegative()
          ? `Pedido ${folioLabel}: se esperaban ${fmt(expected, baseUnit)}, llegaron ${fmt(actual, baseUnit)} (faltan ${fmt(diff.abs(), baseUnit)}).`
          : `Pedido ${folioLabel}: se esperaban ${fmt(expected, baseUnit)}, llegaron ${fmt(actual, baseUnit)} (sobran ${fmt(diff, baseUnit)}).`;
        noteByProduct.set(item.productId, note);
      }
    }
    // El cuadre contra el papel se revisa aqui tambien, no solo en la pantalla: una pestana
    // que lleva horas abierta manda numeros viejos, y una compra descuadrada no se arregla
    // despues porque nadie vuelve a mirar una compra que ya se guardo.
    const descuadre = problemaDeCuadre(
      toCreate.map((entry) => ({
        subtotal: entry.totalPrice,
        rates: { ivaRate: Number(entry.ivaRate), iepsRate: Number(entry.iepsRate) },
      })),
      String(formData.get("documentoTotal") ?? ""),
      String(formData.get("documentoRetenciones") ?? ""),
    );
    if (descuadre) throw new Error(descuadre);

    const toCreateWithNotes = toCreate.map((entry) => ({
      ...entry,
      note: noteByProduct.get(entry.productId) ?? null,
    }));

    // El folio de esta compra, para poder archivar el documento despues de la transaccion.
    let folioAsignado = 0;

    await prisma.$transaction(async (tx) => {
      // Todos los productos capturados en este envio del formulario comparten un solo folio,
      // sin importar cuantos renglones tenga la compra.
      const org = await tx.organization.update({
        where: { id: user.organizationId },
        data: { nextPurchaseFolio: { increment: 1 } },
        select: { nextPurchaseFolio: true },
      });
      const folio = org.nextPurchaseFolio - 1;
      folioAsignado = folio;
      // Si no capturaron el folio de la factura del proveedor, se guarda el folio interno
      // (COM-0043) para que la compra siempre sea localizable por folio desde el buscador.
      const invoiceFolio = invoiceFolioInput || formatPurchaseFolio(folio);
      const withFolios = toCreateWithNotes.map((entry) => ({ ...entry, folio, invoiceFolio }));
      await tx.purchase.createMany({ data: withFolios });

      // La anotacion va dentro de la transaccion: es una sola fila y tiene que quedar si y
      // solo si la compra quedo. Una compra sin su "quien la registro" seria justo el renglon
      // que nadie puede explicar despues.
      const total = toCreate.reduce((suma, fila) => suma.plus(fila.totalPrice), new Decimal(0));
      // De donde salieron los renglones, no solo si venia papel: la captura a mano tambien
      // puede traer la foto adjunta, y decir "desde la foto" de un registro que alguien
      // teclearon haria creer que lo leyo la app.
      const aMano = formData.get("capturaManual") === "1";
      const papel = documento ? (documento.tipo === "XML" ? "el XML de la factura" : "la foto de la nota") : "";
      const origen = !papel ? "" : aMano ? ` a mano, adjuntando ${papel}` : ` desde ${papel}`;
      await anotarEnBitacora(tx, {
        organizationId: user.organizationId,
        sucursalId: user.sucursalId,
        folio,
        type: "REGISTRADA",
        message: `Registro la compra${origen}: ${rows.length} ${rows.length === 1 ? "renglon" : "renglones"} por ${formatMoney(total.toNumber())}.`,
        createdByUserId: user.id,
      });

      if (!purchaseOrder) return;

      for (const item of purchaseOrder.items) {
        const delta = receivedByProduct.get(item.productId);
        if (!delta) continue;
        const prevReceived = new Decimal(item.receivedQuantity ?? 0);
        await tx.purchaseOrderItem.update({
          where: { id: item.id },
          data: { receivedQuantity: prevReceived.plus(delta).toString() },
        });
      }

      const refreshedItems = await tx.purchaseOrderItem.findMany({
        where: { purchaseOrderId: purchaseOrder.id },
      });
      const allComplete = refreshedItems.every((item) =>
        new Decimal(item.receivedQuantity ?? 0).gte(new Decimal(item.quantity)),
      );
      if (allComplete) {
        await tx.purchaseOrder.update({
          where: { id: purchaseOrder.id },
          data: { status: "RECEIVED", receivedAt: new Date() },
        });
      }
    });

    // Los extras van fuera de la transaccion a proposito. Esa transaccion incrementa el folio
    // de la organizacion, asi que mientras este abierta nadie mas puede guardar una compra:
    // meterle ahi un archivo de megas y una vuelta por renglon haria esperar a las demas
    // sucursales. Y si uno de los dos falla, la compra ya quedo bien, que es lo que importa;
    // se registra el error y se sigue, porque devolver "no se pudo registrar la compra" cuando
    // si se registro manda a capturarla otra vez y la deja duplicada.
    if (documento) {
      try {
        await prisma.purchaseDocument.create({
          data: {
            organizationId: user.organizationId,
            sucursalId: user.sucursalId,
            folio: folioAsignado,
            tipo: documento.tipo,
            mimeType: documento.mimeType,
            nombre: documento.nombre,
            contenido: documento.contenido,
            createdByUserId: user.id,
          },
        });
      } catch (error) {
        console.error("No se pudo archivar el documento de la compra:", error);
      }
    }

    if (asociaciones.length > 0) {
      try {
        await guardarAsociaciones({
          organizationId: user.organizationId,
          supplierId,
          createdByUserId: user.id,
          asociaciones,
        });
      } catch (error) {
        console.error("No se pudieron guardar las asociaciones de la compra:", error);
      }
    }

    for (const productId of productIds) {
      await recalcProductCurrentCost(productId);
    }
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo registrar la compra." };
  }

  revalidatePath("/purchases");
  revalidatePath("/products");
  revalidatePath("/orders");
  revalidatePath("/orders/new");
  if (purchaseOrderId) revalidatePath(`/orders/${purchaseOrderId}`);
  redirect("/purchases");
}
