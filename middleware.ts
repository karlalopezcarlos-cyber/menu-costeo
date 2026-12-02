import { NextResponse, type NextRequest } from "next/server";
import { getToken } from "next-auth/jwt";
import { panelForPath, hasPanelAccess, panelDeInicio } from "@/lib/permissions";
import type { Panel } from "@/generated/prisma/client";

/**
 * El unico nombre con el que se sirve la app de cara al publico.
 *
 * Tener dos (fondomx.com y www.fondomx.com) no era un detalle de estetica: la galleta de sesion
 * se guarda por nombre de servidor, asi que cada uno llevaba SU PROPIA sesion. Se podia estar
 * dentro como una persona en uno y como otra en el otro, y al brincar entre ellos la app te
 * cambiaba de cuenta sin avisar. Con uno solo, esa confusion no existe.
 */
const HOST_CANONICO = "www.fondomx.com";

/** Los nombres que se mandan al canonico. Solo publicos: el de Railway y localhost se dejan en paz. */
const HOSTS_A_REDIRIGIR = new Set(["fondomx.com"]);

export default async function middleware(req: NextRequest) {
  // Esto va primero y antes de mirar la sesion: es lo mas barato que hay, y le toca igual a
  // quien todavia no ha entrado.
  const host = (req.headers.get("host") ?? "").split(":")[0].toLowerCase();
  if (HOSTS_A_REDIRIGIR.has(host)) {
    const destino = new URL(req.nextUrl.toString());
    destino.protocol = "https:";
    destino.host = HOST_CANONICO;
    destino.port = "";
    // 308 y no 301: conserva el metodo y el cuerpo, asi que un envio de formulario que caiga
    // en el nombre viejo llega completo al bueno en vez de convertirse en un GET vacio.
    return NextResponse.redirect(destino, 308);
  }

  const token = await getToken({ req, secret: process.env.AUTH_SECRET });
  if (!token) return NextResponse.next();

  const panel = panelForPath(req.nextUrl.pathname);
  if (!panel) return NextResponse.next();

  const role = String(token.role ?? "");
  const allowedPanels = (token.allowedPanels as Panel[] | undefined) ?? [];
  if (hasPanelAccess(role, allowedPanels, panel)) {
    return NextResponse.next();
  }

  // No se rebota al Panel: desde que el Panel se puede quitar, mandar ahi a quien no lo tiene
  // seria un ciclo cerrado. Se manda al primero que si tenga —que por construccion nunca es uno
  // que se le vaya a negar— y si no tiene ninguno, a la raiz, que es la unica pantalla que se lo
  // explica en vez de volverlo a rebotar.
  return NextResponse.redirect(new URL(panelDeInicio(role, allowedPanels) ?? "/", req.url));
}

/**
 * Antes aqui venia la lista de las pantallas con panel, porque eso era lo unico que se revisaba.
 * Ahora tambien se corrige el nombre del servidor, y eso le toca a todo: a /login, a la tienda
 * publica y a la raiz, que son justo las que quedaban fuera. El permiso de panel no cambia: para
 * una ruta sin panel, panelForPath devuelve nulo y la peticion sigue de largo.
 *
 * Se quedan afuera los archivos que Next sirve tal cual y las imagenes: no tienen sesion que
 * revisar y nada mas costarian tiempo.
 */
export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|gif|svg|ico|webp|avif|woff|woff2|txt|xml)$).*)",
  ],
};
