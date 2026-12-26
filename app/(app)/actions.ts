"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { COOKIE_NEGOCIO_ACTIVO, COOKIE_SUCURSAL_ACTIVA, requireOrgSession } from "@/lib/tenant";
import { consolidar } from "@/lib/analytics/consolidar";
import { cambiarFijado } from "@/lib/menu/fijados";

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

/**
 * Pone al dia las ventas que Soft Restaurant ya tiene y Fondo no.
 *
 * Se dispara al entrar a Fondo, no en un horario. Un robot nocturno se cae en silencio y nadie
 * se entera hasta que falta una semana de ventas; esto, en cambio, solo hace falta cuando
 * alguien va a mirar los numeros, y para entonces ya corrio.
 *
 * Nunca avienta: estorbar la entrada a la app por una falla del portal de otro seria peor que
 * la falla. Lo que salio mal se devuelve y se ve en Configuracion.
 */
export async function consolidarVentasDeAnalytics() {
  try {
    const user = await requireOrgSession();
    const r = await consolidar(user.organizationId);
    if (r.cargados > 0) {
      revalidatePath("/sales");
      revalidatePath("/menu-engineering");
      revalidatePath("/settings/punto-de-venta");
    }
    return { cargados: r.cargados, pendientesDeReceta: r.pendientesDeReceta };
  } catch {
    return { cargados: 0, pendientesDeReceta: 0 };
  }
}

/**
 * Fija o quita un modulo de la parte de arriba del menu.
 *
 * Es de la persona que entro, no de un id que llegue del navegador: quien lo manda no elige
 * a quien le cambia el menu.
 */
export async function fijarEnElMenu(section: string, fijar: boolean) {
  const user = await requireOrgSession();
  return cambiarFijado(user.id, section, fijar);
}
