"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { exigirPeriodoAbierto } from "@/lib/cierres";

export async function createInventoryCount(formData: FormData) {
  const user = await requireSucursalContext();

  const dateRaw = String(formData.get("date") ?? "");
  if (!dateRaw) throw new Error("Indica la fecha del conteo.");

  const date = new Date(`${dateRaw}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) throw new Error("Fecha invalida.");

  await exigirPeriodoAbierto(user.sucursalId, date, "Este conteo");

  const existing = await prisma.inventoryCount.findFirst({
    where: { sucursalId: user.sucursalId, date },
  });
  if (existing) {
    // Ya existe un conteo para esta fecha: se abre ese en vez de crear uno duplicado.
    redirect(`/inventory/${existing.id}?existing=1`);
  }

  const count = await prisma.inventoryCount.create({
    data: {
      organizationId: user.organizationId,
      sucursalId: user.sucursalId,
      date,
      createdByUserId: user.id,
    },
  });

  redirect(`/inventory/${count.id}`);
}

export async function deleteInventoryCount(id: string): Promise<void> {
  const user = await requireSucursalContext();

  const count = await prisma.inventoryCount.findFirst({ where: { id, sucursalId: user.sucursalId } });
  if (!count) throw new Error("Conteo no encontrado.");

  // Un conteo es el ancla del periodo: borrar el que lo cerro moveria el costo de ventas de
  // todo lo que viene despues, incluido lo que ya se cerro.
  await exigirPeriodoAbierto(user.sucursalId, count.date, "Ese conteo");

  // Las filas de InventoryCountItem, InventoryCountItemChange (bitacora) y AuditComment quedan
  // borradas en cascada por el schema -- no hace falta borrarlas a mano.
  await prisma.inventoryCount.delete({ where: { id: count.id } });

  revalidatePath("/inventory");
  revalidatePath("/audit");
  revalidatePath("/dashboard");
}
