import { PANEL_DEFS } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";

/**
 * Los modulos que cada persona fijo arriba de su menu.
 *
 * Se guardan las SECCIONES (el primer pedazo del href) y no los href completos: la seccion es
 * con lo que el menu ya agrupa y con lo que decide cual renglon esta activo.
 *
 * Lo guardado NO manda sobre los permisos. El menu solo pinta lo que la persona puede abrir,
 * asi que una seccion fijada y despues prohibida simplemente deja de aparecer, sin tener que
 * ir a limpiar la lista el dia que a alguien le cambian el puesto.
 */

/** Avisos no sale de PANEL_DEFS --lo ve cualquiera-- pero tambien se puede fijar. */
const SECCIONES = new Set(["avisos", ...PANEL_DEFS.map((p) => p.section)]);

/** Un tope, para que la lista no se vuelva el menu entero y deje de servir de atajo. */
export const MAXIMO_FIJADOS = 6;

export function esSeccionDelMenu(section: string): boolean {
  return SECCIONES.has(section);
}

export async function leerFijados(userId: string): Promise<string[]> {
  const u = await prisma.user.findUnique({
    where: { id: userId },
    select: { menuFijado: true },
  });
  return (u?.menuFijado ?? []).filter(esSeccionDelMenu);
}

/**
 * Fija o quita una seccion, y devuelve como quedo la lista.
 *
 * Devuelve `{ error }` en vez de aventar, como todo lo demas de la app. Lo unico que puede
 * salir mal aqui es pedir algo que no es un modulo o pasarse del tope, y las dos cosas se
 * contestan igual de bien con un renglon de texto.
 */
export async function cambiarFijado(
  userId: string,
  section: string,
  fijar: boolean,
): Promise<{ error?: string; fijados?: string[] }> {
  if (!esSeccionDelMenu(section)) return { error: "Ese modulo no existe en el menu." };

  const actuales = await leerFijados(userId);
  if (!fijar) {
    const quedan = actuales.filter((s) => s !== section);
    await prisma.user.update({ where: { id: userId }, data: { menuFijado: quedan } });
    return { fijados: quedan };
  }

  if (actuales.includes(section)) return { fijados: actuales };
  if (actuales.length >= MAXIMO_FIJADOS) {
    return {
      error: `Ya tienes ${MAXIMO_FIJADOS} modulos fijados. Quita uno para fijar otro.`,
      fijados: actuales,
    };
  }

  // Al final: el orden es en el que se fueron fijando, y mover los de antes cada vez que se
  // agrega uno le quitaria a la lista lo unico que la hace util, que es quedarse quieta.
  const quedan = [...actuales, section];
  await prisma.user.update({ where: { id: userId }, data: { menuFijado: quedan } });
  return { fijados: quedan };
}
