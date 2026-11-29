"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import Decimal from "decimal.js";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { buildPurchaseOrderPdf } from "@/lib/pdf/export-purchase-order";
import { cargarDatosDeOrdenPdf } from "@/lib/orders/datos-para-pdf";
import { sendOrderEmail as sendOrderEmailViaResend } from "@/lib/email/send-order-email";

async function getOrder(orderId: string, sucursalId: string) {
  const order = await prisma.purchaseOrder.findFirst({
    where: { id: orderId, sucursalId },
    include: { items: true },
  });
  if (!order) throw new Error("Pedido no encontrado.");
  return order;
}

export async function updatePurchaseOrderItems(orderId: string, formData: FormData) {
  const user = await requireSucursalContext();
  const order = await getOrder(orderId, user.sucursalId);
  const itemById = new Map(order.items.map((i) => [i.id, i]));

  const supplierIdRaw = String(formData.get("supplierId") ?? "").trim();
  const supplierId = supplierIdRaw || null;
  const comment = String(formData.get("comment") ?? "").trim() || null;

  if (supplierId) {
    const supplier = await prisma.supplier.findFirst({
      where: { id: supplierId, organizationId: user.organizationId },
    });
    if (!supplier) throw new Error("Proveedor no encontrado.");
  }

  const toDeleteIds: string[] = [];
  const updates: {
    id: string;
    presentationLabel: string;
    quantity: string;
    itemComment: string | null;
    unitPrice: string | null;
    supplierCode: string | null;
  }[] = [];

  for (const item of order.items) {
    const rawQty = String(formData.get(`qty:${item.id}`) ?? "").trim();
    const presentationLabel = String(formData.get(`presentation:${item.id}`) ?? "").trim();
    const itemComment = String(formData.get(`itemComment:${item.id}`) ?? "").trim() || null;
    const supplierCode = String(formData.get(`supplierCode:${item.id}`) ?? "").trim() || null;

    let quantity: Decimal;
    try {
      quantity = new Decimal(rawQty || "0");
    } catch {
      continue;
    }

    if (quantity.lte(0)) {
      toDeleteIds.push(item.id);
      continue;
    }

    // Un precio en blanco es un precio que todavia no se sabe, no un cero: se guarda nulo para
    // que la orden salga sin la columna de importes en lugar de salir con un total de cero.
    const rawPrice = String(formData.get(`unitPrice:${item.id}`) ?? "").trim();
    let unitPrice: string | null = null;
    if (rawPrice) {
      try {
        const precio = new Decimal(rawPrice);
        if (!precio.isNegative()) unitPrice = precio.toString();
      } catch {
        unitPrice = item.unitPrice === null ? null : item.unitPrice.toString();
      }
    }

    updates.push({
      id: item.id,
      presentationLabel: presentationLabel || itemById.get(item.id)!.presentationLabel,
      quantity: quantity.toString(),
      itemComment,
      unitPrice,
      supplierCode,
    });
  }

  const expectedDateRaw = String(formData.get("expectedDate") ?? "").trim();
  const campo = (nombre: string) => String(formData.get(nombre) ?? "").trim() || null;

  await prisma.$transaction([
    prisma.purchaseOrder.update({
      where: { id: orderId },
      data: {
        supplierId,
        comment,
        expectedDate: expectedDateRaw ? new Date(`${expectedDateRaw}T00:00:00.000Z`) : null,
        shippingMethod: campo("shippingMethod"),
        paymentTerms: campo("paymentTerms"),
        deliverToName: campo("deliverToName"),
        deliveryWindow: campo("deliveryWindow"),
      },
    }),
    ...updates.map(({ id, presentationLabel, quantity, itemComment, unitPrice, supplierCode }) =>
      prisma.purchaseOrderItem.update({
        where: { id },
        data: { presentationLabel, quantity, comment: itemComment, unitPrice, supplierCode },
      }),
    ),
    ...(toDeleteIds.length
      ? [prisma.purchaseOrderItem.deleteMany({ where: { id: { in: toDeleteIds } } })]
      : []),
  ]);

  revalidatePath(`/orders/${orderId}`);
  revalidatePath("/orders");
}

export async function addPurchaseOrderItem(
  orderId: string,
  _prevState: { error?: string; success?: boolean } | undefined,
  formData: FormData,
): Promise<{ error?: string; success?: boolean }> {
  try {
    const user = await requireSucursalContext();
    const order = await getOrder(orderId, user.sucursalId);

    const productId = String(formData.get("productId") ?? "").trim();
    if (!productId) throw new Error("Selecciona un producto.");

    if (order.items.some((item) => item.productId === productId)) {
      throw new Error("Este producto ya esta en el pedido.");
    }

    const rawQty = String(formData.get("quantity") ?? "").trim();
    const quantity = new Decimal(rawQty || "0");
    if (quantity.lte(0)) throw new Error("La cantidad debe ser mayor a cero.");

    const product = await prisma.product.findFirst({
      where: { id: productId, organizationId: user.organizationId },
    });
    if (!product) throw new Error("Producto no encontrado.");

    const presentationLabel = String(formData.get("presentationLabel") ?? "").trim() || product.name;

    await prisma.purchaseOrderItem.create({
      data: { purchaseOrderId: orderId, productId, quantity: quantity.toString(), presentationLabel },
    });
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo agregar el producto." };
  }

  revalidatePath(`/orders/${orderId}`);
  revalidatePath("/orders/new");
  return { success: true };
}

export async function reopenPurchaseOrder(orderId: string) {
  const user = await requireSucursalContext();
  await getOrder(orderId, user.sucursalId);

  await prisma.purchaseOrder.update({
    where: { id: orderId },
    data: { status: "OPEN", receivedAt: null },
  });

  revalidatePath(`/orders/${orderId}`);
  revalidatePath("/orders");
  revalidatePath("/orders/new");
}

export async function sendOrderEmail(
  orderId: string,
  _prevState: { error?: string; success?: boolean } | undefined,
): Promise<{ error?: string; success?: boolean }> {
  try {
    const user = await requireSucursalContext();

    // Se manda la misma orden de compra que se descarga: el proveedor y quien pide tienen que
    // estar viendo el mismo papel.
    const orden = await cargarDatosDeOrdenPdf(orderId, user);
    if (!orden) throw new Error("Pedido no encontrado.");
    if (!orden.supplierEmail) throw new Error("Este proveedor no tiene correo configurado.");

    const pdfBuffer = await buildPurchaseOrderPdf(orden.datos);

    await sendOrderEmailViaResend({
      to: orden.supplierEmail,
      supplierName: orden.datos.supplierName,
      dateLabel: orden.datos.dateLabel,
      organizationName: orden.datos.companyName || "Restaurante",
      pdfBuffer,
    });

    return { success: true };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo enviar el correo." };
  }
}

export async function deletePurchaseOrder(orderId: string) {
  const user = await requireSucursalContext();
  await getOrder(orderId, user.sucursalId);

  await prisma.purchaseOrder.delete({ where: { id: orderId } });

  revalidatePath("/orders");
  revalidatePath("/orders/new");
  redirect("/orders");
}
