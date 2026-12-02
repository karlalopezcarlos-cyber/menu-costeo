"use server";

import { AuthError } from "next-auth";
import { signIn, signOut } from "@/lib/auth";

export async function authenticate(
  _prevState: { error?: string } | undefined,
  formData: FormData,
): Promise<{ error?: string }> {
  // Primero se cierra lo que hubiera abierto, y hasta despues se intenta entrar.
  //
  // El orden importa: si el intento falla, quien lo hizo se queda AFUERA, no dentro de la
  // cuenta del anterior. Entrar con otro correo nunca debe poder terminar en la sesion de
  // alguien mas.
  await signOut({ redirect: false });

  try {
    await signIn("credentials", {
      identifier: formData.get("identifier"),
      password: formData.get("password"),
      redirectTo: "/",
    });
  } catch (error) {
    if (error instanceof AuthError) {
      return { error: "Datos incorrectos. Revisa tu correo o usuario y tu contrasena." };
    }
    // Un acierto tampoco sale por aqui: signIn redirige lanzando, y ese lanzamiento se deja
    // pasar para que Next lo atienda.
    throw error;
  }

  // Si se llega hasta aqui, signIn ni redirigio ni se quejo, y eso no deberia poder pasar.
  // Antes se devolvia {} y la pantalla se quedaba muda: el boton volvia a decir "Entrar", sin
  // error y sin avanzar, y quien lo picaba no tenia forma de saber que no habia pasado nada.
  return { error: "No se pudo completar el acceso. Recarga la pagina e intentalo de nuevo." };
}
