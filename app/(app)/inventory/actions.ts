"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { revisarPeriodoAbierto } from "@/lib/cierres";
import { almacenAlGuardar } from "@/lib/almacenes/captura";
import { almacenesVisibles } from "@/lib/almacenes/permiso";

export type ConteoState = { error?: string };

/**
 * Devuelve el error en vez de aventarlo: capturar en un periodo cerrado es un caso normal, no
 * una falla, y Next.js tapa el texto de los errores que se avientan en produccion.
 */
export async function createInventoryCount(
  _prev: ConteoState | undefined,
  formData: FormData,
): Promise<ConteoState> {
  const user = await requireSucursalContext();

  const dateRaw = String(formData.get("date") ?? "");
  if (!dateRaw) return { error: "Indica la fecha del conteo." };

  const date = new Date(`${dateRaw}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return { error: "Fecha invalida." };

  const cerrado = await revisarPeriodoAbierto(user.sucursalId, date, "Este conteo");
  if (cerrado) return { error: cerrado };

  const almacen = await almacenAlGuardar(
    user.organizationId,
    user.sucursalId,
    String(formData.get("warehouseId") ?? "") || null,
    undefined,
    almacenesVisibles(user),
  );
  if (almacen.error) return { error: almacen.error };

  // El duplicado es por fecha Y ALMACEN. Contar la panaderia y la operacion el mismo dia no es
  // duplicar: son dos hojas distintas de dos lugares distintos, y es justo como se reparte una
  // sucursal. Sin el almacen en esta llave, levantar el conteo del segundo almacen abria el del
  // primero y acababas sobrescribiendole las cantidades.
  const existing = await prisma.inventoryCount.findFirst({
    where: { sucursalId: user.sucursalId, date, warehouseId: almacen.warehouseId ?? null },
  });
  if (existing) {
    // Ya existe el conteo de ese dia y ese almacen: se abre ese en vez de crear uno duplicado.
    redirect(`/inventory/${existing.id}?existing=1`);
  }

  const count = await prisma.inventoryCount.create({
    data: {
      organizationId: user.organizationId,
      sucursalId: user.sucursalId,
      warehouseId: almacen.warehouseId ?? null,
      date,
      createdByUserId: user.id,
    },
  });

  redirect(`/inventory/${count.id}`);
}

export async function deleteInventoryCount(id: string): Promise<ConteoState> {
  const user = await requireSucursalContext();

  const count = await prisma.inventoryCount.findFirst({ where: { id, sucursalId: user.sucursalId } });
  if (!count) return { error: "Conteo no encontrado." };

  // Un conteo es el ancla del periodo: borrar el que lo cerro moveria el costo de ventas de
  // todo lo que viene despues, incluido lo que ya se cerro.
  const cerrado = await revisarPeriodoAbierto(user.sucursalId, count.date, "Ese conteo");
  if (cerrado) return { error: cerrado };

  // Las filas de InventoryCountItem, InventoryCountItemChange (bitacora) y AuditComment quedan
  // borradas en cascada por el schema -- no hace falta borrarlas a mano.
  await prisma.inventoryCount.delete({ where: { id: count.id } });

  revalidatePath("/inventory");
  revalidatePath("/audit");
  revalidatePath("/dashboard");
  return {};
}
