import { prisma } from "@/lib/prisma";
import { veTodasLasSucursales } from "@/lib/permissions";
import type { PrismaClient } from "@/generated/prisma/client";

export type Cliente = PrismaClient | Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0];

/**
 * Quien entra a esta sucursal: la gente activa del negocio que ademas la alcanza.
 *
 * Vive en un solo lugar porque dos pantallas distintas cuelgan de ella y tienen que decir lo
 * mismo: es el denominador del "visto 8 de 12" del tablero de avisos y es la lista de con
 * quien se puede compartir un pendiente. Si se separaran, el tablero contaria a doce personas
 * y el selector ofreceria otras.
 *
 * El papel se revisa con veTodasLasSucursales y no con una lista escrita aqui. Por eso se
 * traen los del negocio y se filtra en memoria en vez de preguntar por el papel en la
 * consulta: una copia de esa lista seria una segunda verdad, y el dia que se agregue un papel
 * nuevo las dos dirian cosas distintas sin que nada avise. Son decenas de personas por
 * negocio, asi que no cuesta nada.
 */
export async function genteDeLaSucursal(
  organizationId: string,
  sucursalId: string,
  cliente: Cliente = prisma,
): Promise<{ id: string; nombre: string }[]> {
  const usuarios = await cliente.user.findMany({
    where: { isActive: true, organizaciones: { some: { organizationId } } },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      sucursales: { select: { sucursalId: true } },
    },
    orderBy: { name: "asc" },
  });
  return usuarios
    .filter(
      (u) =>
        veTodasLasSucursales(u.role) || u.sucursales.some((x) => x.sucursalId === sucursalId),
    )
    .map((u) => ({ id: u.id, nombre: u.name?.trim() || u.email }));
}
