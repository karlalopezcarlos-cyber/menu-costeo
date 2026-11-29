import sharp from "sharp";
import { prisma } from "@/lib/prisma";
import { formatOrderFolio } from "@/lib/orders/folio";
import { UNIT_LABELS, type UnitValue } from "@/lib/units";
import type { PurchaseOrderPdfData, PurchaseOrderPdfItem } from "@/lib/pdf/export-purchase-order";

/**
 * Arma la orden de compra que se imprime.
 *
 * Vive aqui y no en la ruta de descarga porque el mismo documento se manda por correo: si cada
 * camino armara el suyo, el proveedor recibiria una orden distinta a la que uno descargo, y la
 * discusion al reclamar seria sobre cual de las dos vale.
 */
export async function cargarDatosDeOrdenPdf(
  orderId: string,
  contexto: { organizationId: string; sucursalId: string },
): Promise<{ datos: PurchaseOrderPdfData; folioLabel: string; supplierEmail: string | null } | null> {
  const order = await prisma.purchaseOrder.findFirst({
    where: { id: orderId, sucursalId: contexto.sucursalId },
    include: {
      items: { include: { product: true }, orderBy: { createdAt: "asc" } },
      supplier: true,
      sucursal: true,
    },
  });
  if (!order) return null;

  const organization = await prisma.organization.findUnique({
    where: { id: contexto.organizationId },
    select: { name: true, logo: true },
  });

  const sucursal = order.sucursal;
  const items: PurchaseOrderPdfItem[] = order.items.map((item) => {
    const cantidad = Number(item.quantity);
    const unidad = UNIT_LABELS[item.product.baseUnit as UnitValue] ?? item.product.baseUnit;
    // La presentacion solo aporta cuando dice algo distinto de "<cantidad> <unidad>", que es
    // lo que ya se imprime en sus propias columnas.
    const presentacion =
      item.presentationLabel && item.presentationLabel !== `${cantidad} ${unidad}`
        ? item.presentationLabel
        : null;
    return {
      quantity: cantidad,
      unitLabel: unidad,
      supplierCode: item.supplierCode,
      productName: item.product.name,
      presentationLabel: presentacion,
      unitPrice: item.unitPrice === null ? null : Number(item.unitPrice),
      comment: item.comment,
    };
  });

  // El encabezado va a nombre de la razon social cuando la hay: es con la que el proveedor
  // factura y con la que se reclama. El nombre comercial de la organizacion es la alternativa.
  const quienPide = sucursal.razonSocial ?? organization?.name ?? "";
  const folioLabel = formatOrderFolio(order.folio);
  const logo = organization?.logo ? await sinMargenes(Buffer.from(organization.logo)) : null;

  return {
    folioLabel,
    supplierEmail: order.supplier?.email ?? null,
    datos: {
      folioLabel,
      dateLabel: order.createdAt.toLocaleDateString("es-MX", { timeZone: "America/Mexico_City" }),
      logo,

      companyName: quienPide,
      companyAddressLines: renglones(sucursal.businessAddress),
      companyRfc: sucursal.rfc,
      companyPhone: sucursal.orderPhone,

      supplierCode: order.supplier?.code ?? null,
      supplierName: order.supplier?.name ?? "Sin proveedor",
      supplierAddress: order.supplier?.address ?? null,
      supplierPhone: order.supplier?.phone ?? null,
      supplierRfc: order.supplier?.rfc ?? null,

      shippingMethod: order.shippingMethod ?? sucursal.defaultShippingMethod,
      paymentTerms: order.paymentTerms,
      currency: order.currency,
      expectedDateLabel: order.expectedDate
        ? order.expectedDate.toLocaleDateString("es-MX", { timeZone: "UTC" })
        : null,

      billToName: sucursal.razonSocial,
      billToAddressLines: [
        ...renglones(sucursal.fiscalAddress),
        sucursal.codigoPostalFiscal ? `CP. ${sucursal.codigoPostalFiscal}` : "",
      ].filter(Boolean),
      billToRfc: sucursal.rfc,

      deliverToName: order.deliverToName ?? sucursal.defaultDeliverToName,
      deliveryPlace: sucursal.name,
      deliveryAddressLines: renglones(sucursal.deliveryAddress ?? sucursal.businessAddress),
      deliveryWindow: order.deliveryWindow ?? sucursal.defaultDeliveryWindow,

      items,
      notes: order.comment,
    },
  };
}

/**
 * Le quita al logo el marco de color uniforme que casi siempre trae el archivo.
 *
 * El PDF escala la imagen completa, margenes incluidos, asi que un logo guardado dentro de un
 * cuadro blanco se imprime chiquito en medio de un hueco y no hay forma de agrandarlo sin
 * agrandar tambien el hueco. Recortar ese borde es lo unico que de verdad lo hace crecer.
 *
 * Si algo sale mal --un logo de un solo color, que `trim` deja en nada, o un formato que sharp
 * no entiende-- se devuelve el original: un logo con marco se ve mal, ninguno se ve peor.
 */
async function sinMargenes(logo: Buffer): Promise<Buffer> {
  try {
    const recortado = await sharp(logo).trim({ threshold: 12 }).toBuffer();
    return recortado.length > 0 ? recortado : logo;
  } catch {
    return logo;
  }
}

/** Parte un domicilio de varios renglones en las lineas que se van a imprimir. */
function renglones(texto: string | null | undefined): string[] {
  if (!texto) return [];
  return texto
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
}
