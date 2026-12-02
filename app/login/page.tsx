import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import LoginForm from "./LoginForm";

/**
 * Acceso.
 *
 * Esta pantalla SIEMPRE se abre sin sesion. Si quien llega todavia trae una abierta, se va
 * primero a cerrarla y regresa aqui limpio.
 *
 * No es un detalle de comodidad. Antes, alguien que llegaba a /login con la sesion de otra
 * persona todavia viva tecleaba su correo y su contrasena, el intento no prosperaba, y como
 * nadie habia cerrado la sesion anterior, la siguiente pantalla lo metia a la cuenta del
 * anterior. Asi fue como el dueno de una organizacion acabo viendo el Estado de Resultados de
 * otra: no porque el candado de datos fallara --ese filtra bien por organizacion-- sino porque
 * un intento de entrar que no sirve dejaba en pie a quien ya estaba.
 *
 * La regla es esa: pisar /login significa que alguien quiere entrar, y a partir de ese momento
 * nadie esta adentro hasta que se compruebe quien es.
 */
export default async function LoginPage() {
  const session = await auth();
  if (session?.user) redirect("/login/salir");

  return <LoginForm />;
}
