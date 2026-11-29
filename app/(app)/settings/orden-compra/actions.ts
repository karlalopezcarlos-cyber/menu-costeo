"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";

export type DatosOrdenState = { error?: string; ok?: boolean };

/**
 * Guarda los datos que se imprimen en la orden de compra de esta sucursal.
 *
 * Solo toca la sucursal en la que esta parado quien edita. Las demas no se enteran: el domicilio
 * de entrega y quien recibe son distintos en cada una, y escribirlos a todas de un jalon seria
 * mandar la mercancia al lugar equivocado.
 */
export async function guardarDatosDeOrden(
  _prev: DatosOrdenState | undefined,
  formData: FormData,
): Promise<DatosOrdenState> {
  try {
    const user = await requireSucursalContext();
    if (user.role !== "OWNER") {
      throw new Error("Solo el dueno de la cuenta puede cambiar estos datos.");
    }

    const campo = (nombre: string) => String(formData.get(nombre) ?? "").trim() || null;

    await prisma.sucursal.update({
      where: { id: user.sucursalId },
      data: {
        orderPhone: campo("orderPhone"),
        fiscalAddress: campo("fiscalAddress"),
        deliveryAddress: campo("deliveryAddress"),
        defaultDeliverToName: campo("defaultDeliverToName"),
        defaultDeliveryWindow: campo("defaultDeliveryWindow"),
        defaultShippingMethod: campo("defaultShippingMethod"),
      },
    });

    revalidatePath("/settings/orden-compra");
    revalidatePath("/orders");
    return { ok: true };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudieron guardar los datos." };
  }
}
