"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import Decimal from "decimal.js";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { recordarEnLista } from "@/lib/orders/lista-proveedor";

export type PedidoProveedorState = { error?: string };

type RenglonCrudo = {
  productId?: unknown;
  quantity?: unknown;
  presentationLabel?: unknown;
  unitPrice?: unknown;
  supplierCode?: unknown;
  comment?: unknown;
};

function texto(valor: unknown): string {
  return String(valor ?? "").trim();
}

/**
 * Crea un pedido eligiendo nada mas al proveedor, sin pasar por inventario.
 *
 * Al guardarlo tambien se guarda la lista: lo que se pidio hoy es lo que se va a proponer la
 * proxima vez. Esa es toda la "inteligencia" del asunto y es la que importa -- no adivinar
 * cantidades, sino no volver a teclear lo mismo.
 */
export async function crearPedidoDeProveedor(
  _prev: PedidoProveedorState | undefined,
  formData: FormData,
): Promise<PedidoProveedorState> {
  let orderId = "";
  try {
    const user = await requireSucursalContext();

    const supplierId = texto(formData.get("supplierId"));
    if (!supplierId) return { error: "Elige a que proveedor se le pide." };

    const supplier = await prisma.supplier.findFirst({
      where: { id: supplierId, organizationId: user.organizationId },
      select: { id: true, name: true },
    });
    if (!supplier) return { error: "Ese proveedor no existe." };

    let crudos: RenglonCrudo[];
    try {
      crudos = JSON.parse(String(formData.get("renglones") ?? "[]"));
    } catch {
      return { error: "Datos del pedido invalidos." };
    }
    if (!Array.isArray(crudos) || crudos.length === 0) {
      return { error: "Marca al menos un producto para pedir." };
    }

    const productIds = [...new Set(crudos.map((r) => texto(r.productId)).filter(Boolean))];
    const productos = await prisma.product.findMany({
      where: { id: { in: productIds }, organizationId: user.organizationId },
      select: { id: true, name: true },
    });
    const porId = new Map(productos.map((p) => [p.id, p]));

    const vistos = new Set<string>();
    const items = crudos.map((crudo, i) => {
      const productId = texto(crudo.productId);
      const producto = porId.get(productId);
      if (!producto) throw new Error(`Producto invalido en el renglon ${i + 1}.`);
      if (vistos.has(productId)) throw new Error(`"${producto.name}" esta dos veces en el pedido.`);
      vistos.add(productId);

      const quantity = new Decimal(texto(crudo.quantity) || "0");
      if (quantity.lte(0)) throw new Error(`La cantidad de "${producto.name}" tiene que ser mayor a cero.`);

      const precioTexto = texto(crudo.unitPrice);
      let unitPrice: string | null = null;
      if (precioTexto) {
        const precio = new Decimal(precioTexto);
        if (precio.isNegative()) throw new Error(`El precio de "${producto.name}" no puede ser negativo.`);
        unitPrice = precio.toString();
      }

      return {
        productId,
        quantity: quantity.toString(),
        presentationLabel: texto(crudo.presentationLabel) || producto.name,
        unitPrice,
        supplierCode: texto(crudo.supplierCode) || null,
        comment: texto(crudo.comment) || null,
      };
    });

    const expectedDateRaw = texto(formData.get("expectedDate"));
    const order = await prisma.$transaction(async (tx) => {
      const org = await tx.organization.update({
        where: { id: user.organizationId },
        data: { nextOrderFolio: { increment: 1 } },
        select: { nextOrderFolio: true },
      });
      const creado = await tx.purchaseOrder.create({
        data: {
          organizationId: user.organizationId,
          sucursalId: user.sucursalId,
          folio: org.nextOrderFolio - 1,
          supplierId,
          createdByUserId: user.id,
          comment: texto(formData.get("comment")) || null,
          expectedDate: expectedDateRaw ? new Date(`${expectedDateRaw}T00:00:00.000Z`) : null,
          shippingMethod: texto(formData.get("shippingMethod")) || null,
          paymentTerms: texto(formData.get("paymentTerms")) || null,
          deliverToName: texto(formData.get("deliverToName")) || null,
          deliveryWindow: texto(formData.get("deliveryWindow")) || null,
          items: { create: items },
        },
        select: { id: true },
      });

      await recordarEnLista(tx, {
        organizationId: user.organizationId,
        sucursalId: user.sucursalId,
        supplierId,
        items: items.map((i) => ({
          productId: i.productId,
          quantity: i.quantity,
          presentationLabel: i.presentationLabel,
          supplierCode: i.supplierCode,
        })),
      });

      return creado;
    });

    orderId = order.id;
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo crear el pedido." };
  }

  revalidatePath("/orders");
  redirect(`/orders/${orderId}`);
}

/**
 * Saca un producto de la lista de ese proveedor.
 *
 * No borra ningun pedido ni ninguna compra: solo deja de proponerlo. Es lo que vuelve
 * manejable una lista que lleva dos anos creciendo.
 */
export async function quitarDeListaDeProveedor(supplierId: string, productId: string): Promise<void> {
  const user = await requireSucursalContext();
  await prisma.supplierOrderLine.deleteMany({
    where: { sucursalId: user.sucursalId, supplierId, productId },
  });
  revalidatePath("/orders/proveedor");
}
