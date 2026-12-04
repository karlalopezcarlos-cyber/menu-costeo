import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import {
  veTodasLasSucursales,
  hasPanelAccess,
  panelDeInicio,
  negocioActivo,
  sucursalActiva,
} from "@/lib/permissions";
import type { Panel, Role } from "@/generated/prisma/client";

/** Cookie con el negocio que esta mirando ahorita quien tiene mas de uno. */
export const COOKIE_NEGOCIO_ACTIVO = "activeOrganizationId";

/** Cookie con la sucursal activa dentro de ese negocio. */
export const COOKIE_SUCURSAL_ACTIVA = "activeSucursalId";

/**
 * Exige una sesion con negocio y resuelve CUAL negocio esta activo.
 *
 * Aqui es donde se decide, y en ningun otro lado. Antes bastaba con leer un campo del usuario,
 * porque cada persona pertenecia a uno solo; ahora puede pertenecer a varios y la eleccion llega
 * en una cookie. Esa cookie se valida SIEMPRE contra la lista de la sesion, por la misma razon
 * que la de sucursal: es un dato que quien navega puede escribir a mano, y si se tomara tal cual,
 * teclear el id de otro negocio seria entrar a ese negocio.
 *
 * Que esto devuelva `organizationId` igual que antes no es casualidad: es lo que deja que las
 * ~130 pantallas que lo consumen no se enteren de nada y sigan filtrando por el negocio correcto.
 *
 * Devuelve ademas `negociosDisponibles`, que es un subconjunto: los negocios donde la persona
 * ademas de estar conectada tiene donde trabajar. Solo lo usa el selector de arriba.
 */
export async function requireOrgSession() {
  const session = await auth();
  if (!session?.user) redirect("/login");

  // Sin ningun negocio no se rebota a /login: ahi volveria a entrar bien y a rebotar otra vez,
  // y por fuera se ve igual que un acceso que no hace nada. La raiz es la unica pantalla que
  // puede explicarselo en vez de mandarlo de regreso.
  if (session.user.organizationIds.length === 0) redirect("/");

  const disponibles = await negociosDondePuedeTrabajar(session.user);
  const elegido = (await cookies()).get(COOKIE_NEGOCIO_ACTIVO)?.value;

  // Si no puede trabajar en ninguno se sigue adelante con la lista completa: quien decide que
  // hacer con eso es requireSucursalContext, que lo manda a una pantalla que lo explica. Aqui
  // dejarlo sin negocio activo solo lo sacaria de la app sin decirle nada.
  const lista = disponibles.length > 0 ? disponibles : session.user.organizationIds;
  const organizationId = negocioActivo(lista, elegido);
  if (!organizationId) redirect("/");

  return { ...session.user, organizationId, negociosDisponibles: disponibles };
}

/**
 * De los negocios a los que esta conectada, en cuales puede de verdad trabajar hoy.
 *
 * "Conectada" y "puede trabajar" no son lo mismo. A un encargado se le conecta a un negocio y
 * ademas se le asignan sucursales ahi; si lo segundo falta, entrar a ese negocio no le muestra
 * nada. Esta lista es la que alimenta el selector de arriba, para que no le ofrezca un
 * restaurante donde no tiene nada que hacer.
 *
 * Para el dueno basta con que el negocio tenga una sucursal activa, porque las ve todas sin que
 * nadie se las asigne. Para el encargado y el personal, tiene que ser una de las suyas.
 *
 * La consulta se salta cuando la persona tiene un solo negocio, que es el caso de casi todos:
 * no hay nada que elegir y no vale la pena pagar una consulta en cada pantalla de la app.
 */
async function negociosDondePuedeTrabajar(user: {
  organizationIds: string[];
  sucursalIds: string[];
  role: Role;
}): Promise<string[]> {
  if (user.organizationIds.length <= 1) return user.organizationIds;

  const sucursales = await prisma.sucursal.findMany({
    where: {
      organizationId: { in: user.organizationIds },
      isActive: true,
      ...(veTodasLasSucursales(user.role) ? {} : { id: { in: user.sucursalIds } }),
    },
    select: { organizationId: true },
    distinct: ["organizationId"],
  });

  // Se filtra la lista original en vez de devolver la de la consulta, para conservar el orden:
  // el primero de la lista es el negocio al que entra cuando no ha elegido ninguno.
  const conAcceso = new Set(sucursales.map((s) => s.organizationId));
  return user.organizationIds.filter((id) => conAcceso.has(id));
}

/**
 * Sucursal activa para leer/escribir datos operativos.
 *
 * OWNER/SUPERADMIN ven/cambian entre TODAS las sucursales de su organizacion (sin importar
 * sucursalIds) usando la cookie "activeSucursalId" que pone el selector del layout; si no hay
 * cookie o apunta a una que ya no existe/esta inactiva, se cae a la sucursal central.
 *
 * STAFF y MANAGER (el encargado de sucursal) estan restringidos a la interseccion de dos cosas:
 * las sucursales que tienen asignadas (user.sucursalIds) Y las del negocio activo. Las dos, no
 * una. La cookie "activeSucursalId" se valida contra esa interseccion, para que no puedan entrar
 * a una sucursal ajena escribiendo la cookie a mano.
 *
 * El filtro por negocio no es adorno. user.sucursalIds trae TODAS las asignaciones de la persona,
 * y desde que una persona puede pertenecer a varios negocios, esas asignaciones pueden ser de
 * negocios distintos. Sin ese filtro, un encargado que cambiaba de negocio se quedaba operando la
 * sucursal del anterior: arriba decia un restaurante y abajo se veian las recetas y los numeros
 * de otro.
 *
 * El encargado tiene todos los paneles, pero eso es otra pregunta: lo que ve dentro de ellos se
 * decide aqui, y aqui esta encerrado igual que el STAFF.
 */
export async function requireSucursalContext() {
  const user = await requireOrgSession();

  if (!veTodasLasSucursales(user.role)) {
    if (user.sucursalIds.length === 0) redirect("/sin-sucursal");

    // Las suyas, PERO SOLO LAS DE ESTE NEGOCIO. El filtro por organizationId es el candado, y es
    // nuevo: antes sobraba, porque una persona pertenecia a un solo negocio y sus sucursales no
    // podian ser de otro. Al poder cambiar de negocio eso dejo de ser cierto, y sin este filtro
    // un encargado conectado a varios negocios se quedaba con la sucursal del anterior: la
    // pantalla decia un restaurante arriba y mostraba las recetas y los numeros de otro.
    const propias = await prisma.sucursal.findMany({
      where: { id: { in: user.sucursalIds }, organizationId: user.organizationId, isActive: true },
      orderBy: [{ isCentral: "desc" }, { name: "asc" }],
      select: { id: true },
    });

    // Estar conectado a un negocio y no tener sucursal ahi es un estado legitimo, no una falla,
    // y por eso se manda a una pantalla que lo explica en vez de tronar. Lo que no se vale es
    // caer en la sucursal de otro negocio, que es justo lo que pasaba.
    if (propias.length === 0) redirect("/sin-sucursal");

    const cookieStore = await cookies();
    const elegida = cookieStore.get(COOKIE_SUCURSAL_ACTIVA)?.value;
    const sucursalId = sucursalActiva(
      propias.map((s) => s.id),
      elegida,
    );
    if (!sucursalId) redirect("/sin-sucursal");
    return { ...user, sucursalId };
  }

  const cookieStore = await cookies();
  const activeId = cookieStore.get(COOKIE_SUCURSAL_ACTIVA)?.value;

  if (activeId) {
    const active = await prisma.sucursal.findFirst({
      where: { id: activeId, organizationId: user.organizationId, isActive: true },
      select: { id: true },
    });
    if (active) return { ...user, sucursalId: active.id };
  }

  const central = await prisma.sucursal.findFirst({
    where: { organizationId: user.organizationId, isCentral: true },
    select: { id: true },
  });
  // Esto dejo de ser imposible el dia que una persona pudo cambiar de negocio: puede caer en uno
  // a medio dar de alta. El mensaje dice que hacer en vez de solo tronar.
  if (!central) {
    throw new Error(
      "Este negocio todavia no tiene una sucursal central. Pidele a quien lo dio de alta que la configure antes de usarlo.",
    );
  }

  return { ...user, sucursalId: central.id };
}

/**
 * Exige que quien entra tenga ese panel, ya con la sucursal resuelta.
 *
 * El middleware ya filtra por panel, pero lee la cookie tal cual, sin releer la base: en el
 * primer request despues de quitarle un acceso a alguien todavia trae el token viejo. Este es el
 * candado que no se puede saltar, y por eso el Panel de inicio —donde esta el Estado de
 * Resultados— lo usa.
 */
export async function requirePanelContext(panel: Panel) {
  const user = await requireSucursalContext();
  if (!hasPanelAccess(user.role, user.allowedPanels, panel)) {
    redirect(panelDeInicio(user.role, user.allowedPanels) ?? "/");
  }
  return user;
}

/** Exige una sesion con uno de los roles indicados; redirige a /login si no cumple. */
export async function requireRole(roles: Role[]) {
  const session = await auth();
  if (!session?.user || !roles.includes(session.user.role)) {
    redirect("/login");
  }
  return session.user;
}
