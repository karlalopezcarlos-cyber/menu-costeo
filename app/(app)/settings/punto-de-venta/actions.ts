"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { nuevoToken } from "@/lib/pos/recepcion";

export type EstadoDeConexion = { error?: string; aviso?: string };

/**
 * Enciende la conexion de esta sucursal, o le cambia la llave.
 *
 * Cambiar la llave deja sorda la caja hasta que alguien vaya a teclear la nueva, y eso es a
 * proposito: es la unica forma de cortar de golpe a una llave que se filtro.
 */
export async function generarLlave(): Promise<EstadoDeConexion> {
  const user = await requireSucursalContext();
  if (user.role !== "OWNER") return { error: "Solo el dueno de la cuenta puede hacer esto." };

  const existente = await prisma.posConexion.findUnique({
    where: { sucursalId: user.sucursalId },
    select: { id: true },
  });

  if (existente) {
    await prisma.posConexion.update({
      where: { id: existente.id },
      data: { token: nuevoToken(), activa: true },
    });
    revalidatePath("/settings/punto-de-venta");
    return {
      aviso:
        "Llave nueva lista. La caja va a dejar de mandar hasta que alguien teclee esta en Soft Restaurant.",
    };
  }

  await prisma.posConexion.create({
    data: {
      organizationId: user.organizationId,
      sucursalId: user.sucursalId,
      token: nuevoToken(),
      createdByUserId: user.id,
    },
  });

  revalidatePath("/settings/punto-de-venta");
  return {};
}

/** Apaga o enciende la puerta sin cambiar la llave. */
export async function cambiarEstado(activa: boolean): Promise<EstadoDeConexion> {
  const user = await requireSucursalContext();
  if (user.role !== "OWNER") return { error: "Solo el dueno de la cuenta puede hacer esto." };

  const conexion = await prisma.posConexion.findUnique({
    where: { sucursalId: user.sucursalId },
    select: { id: true },
  });
  if (!conexion) return { error: "Esta sucursal todavia no tiene conexion." };

  await prisma.posConexion.update({ where: { id: conexion.id }, data: { activa } });
  revalidatePath("/settings/punto-de-venta");
  return {};
}
