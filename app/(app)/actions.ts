"use server";

import { cookies } from "next/headers";
import { COOKIE_NEGOCIO_ACTIVO, COOKIE_SUCURSAL_ACTIVA } from "@/lib/tenant";

const UN_ANO = 60 * 60 * 24 * 365;

/** Sucursal activa para un OWNER/SUPERADMIN mientras navega la app (no aplica a STAFF, que tiene sucursal fija). */
export async function setActiveSucursal(sucursalId: string) {
  const store = await cookies();
  store.set(COOKIE_SUCURSAL_ACTIVA, sucursalId, { path: "/", maxAge: UN_ANO });
}

/**
 * Negocio activo para quien entra a mas de uno.
 *
 * Se escribe sin comprobar nada, igual que la de sucursal: el candado esta en requireOrgSession,
 * que valida la cookie contra la lista de la sesion antes de hacerle caso. Poner la validacion
 * tambien aqui daria falsa tranquilidad, porque la cookie se puede escribir sin pasar por esta
 * accion.
 *
 * Lo que si hace falta es BORRAR la sucursal activa. Es una sola cookie para toda la app, no una
 * por negocio: si se queda la del negocio anterior, al llegar al nuevo ya no es valida, se
 * descarta en silencio y aterrizas en la central sin que nadie te diga por que. Borrarla deja que
 * el negocio nuevo escoja su propia sucursal de entrada.
 */
export async function setActiveOrganizacion(organizationId: string) {
  const store = await cookies();
  store.set(COOKIE_NEGOCIO_ACTIVO, organizationId, { path: "/", maxAge: UN_ANO });
  store.delete(COOKIE_SUCURSAL_ACTIVA);
}
