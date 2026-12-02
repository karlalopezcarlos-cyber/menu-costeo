import { signOut } from "@/lib/auth";

/**
 * Cierra la sesion que hubiera y devuelve a /login.
 *
 * Vive en una ruta aparte y no en la pagina porque una galleta solo se puede borrar desde una
 * accion o un manejador de ruta: durante el pintado de una pagina no se puede tocar.
 */
export async function GET() {
  await signOut({ redirectTo: "/login" });
}
