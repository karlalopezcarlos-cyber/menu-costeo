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
/**
 * A quien le puedo escribir en FondoChat: quien comparte CUALQUIERA de mis sucursales.
 *
 * Distinto de `genteDeLaSucursal`, y la diferencia importa: esa pregunta "quien trabaja en la
 * sucursal que estoy mirando ahorita". Para una pantalla de inventario eso es exactamente lo
 * que se quiere; para el chat no, porque 11 de las 25 personas activas trabajan en mas de una
 * sucursal y entonces con quien podias hablar cambiaba segun el selector de arriba. Gerardo y
 * David acabaron con DOS conversaciones entre ellos --ocho mensajes de cada lado-- sin saberlo.
 *
 * Quien ve todas las sucursales alcanza a todo su negocio, y es alcanzado desde cualquiera: es
 * la misma linea que `veTodasLasSucursales` traza en todas partes, y dos respuestas distintas a
 * la misma pregunta de alcance terminan en una pantalla que ensenia a alguien al que no se le
 * puede escribir.
 */
export async function genteQueAlcanzo(
  organizationId: string,
  userId: string,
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

  const yo = usuarios.find((u) => u.id === userId);
  if (!yo) return [];
  const mias = new Set(yo.sucursales.map((s) => s.sucursalId));
  const veoTodo = veTodasLasSucursales(yo.role);

  return usuarios
    .filter(
      (u) =>
        veoTodo ||
        veTodasLasSucursales(u.role) ||
        u.sucursales.some((s) => mias.has(s.sucursalId)),
    )
    .map((u) => ({ id: u.id, nombre: u.name?.trim() || u.email }));
}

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
