import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { veTodasLasSucursales, hasPanelAccess, panelDeInicio, negocioActivo } from "@/lib/permissions";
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
 */
export async function requireOrgSession() {
  const session = await auth();
  if (!session?.user) redirect("/login");

  // Sin ningun negocio no se rebota a /login: ahi volveria a entrar bien y a rebotar otra vez,
  // y por fuera se ve igual que un acceso que no hace nada. La raiz es la unica pantalla que
  // puede explicarselo en vez de mandarlo de regreso.
  if (session.user.organizationIds.length === 0) redirect("/");

  const elegido = (await cookies()).get(COOKIE_NEGOCIO_ACTIVO)?.value;
  const organizationId = negocioActivo(session.user.organizationIds, elegido);
  if (!organizationId) redirect("/");

  return { ...session.user, organizationId };
}

/**
 * Sucursal activa para leer/escribir datos operativos.
 *
 * OWNER/SUPERADMIN ven/cambian entre TODAS las sucursales de su organizacion (sin importar
 * sucursalIds) usando la cookie "activeSucursalId" que pone el selector del layout; si no hay
 * cookie o apunta a una que ya no existe/esta inactiva, se cae a la sucursal central.
 *
 * STAFF y MANAGER (el encargado de sucursal) estan restringidos a las sucursales listadas en
 * user.sucursalIds (pueden tener una o varias). Con una sola, se usa directo sin necesitar
 * cookie. Con varias, usa la misma cookie "activeSucursalId" pero validada contra SU PROPIA
 * lista (nunca contra todas las de la organizacion) para que no puedan acceder a una sucursal
 * ajena manipulando la cookie a mano.
 *
 * El encargado tiene todos los paneles, pero eso es otra pregunta: lo que ve dentro de ellos se
 * decide aqui, y aqui esta encerrado igual que el STAFF.
 */
export async function requireSucursalContext() {
  const user = await requireOrgSession();

  if (!veTodasLasSucursales(user.role)) {
    if (user.sucursalIds.length === 0) {
      throw new Error("Tu usuario no tiene ninguna sucursal asignada. Contacta al dueno de la cuenta.");
    }

    if (user.sucursalIds.length === 1) {
      return { ...user, sucursalId: user.sucursalIds[0] };
    }

    const cookieStore = await cookies();
    const activeId = cookieStore.get(COOKIE_SUCURSAL_ACTIVA)?.value;

    if (activeId && user.sucursalIds.includes(activeId)) {
      const active = await prisma.sucursal.findFirst({
        where: { id: activeId, isActive: true },
        select: { id: true },
      });
      if (active) return { ...user, sucursalId: active.id };
    }

    const fallback = await prisma.sucursal.findFirst({
      where: { id: { in: user.sucursalIds }, isActive: true },
      orderBy: [{ isCentral: "desc" }, { name: "asc" }],
      select: { id: true },
    });
    if (!fallback) throw new Error("Ninguna de tus sucursales asignadas esta activa.");
    return { ...user, sucursalId: fallback.id };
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
