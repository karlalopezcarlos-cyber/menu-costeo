/**
 * El nombre corto con el que alguien entra, en vez de su correo.
 *
 * Existe porque teclear "karlalopezcarlos@gmail.com" en la tablet de la cocina, con las manos
 * mojadas y el autocorrector encima, es la razon por la que la gente deja la sesion abierta.
 *
 * Dos reglas lo sostienen, y las dos son de seguridad, no de estetica:
 *
 *  - Nunca lleva arroba. Asi un usuario no puede jamas parecerse al correo de otra persona, y
 *    al entrar se sabe sin ambiguedad si lo que se tecleo es un correo o un usuario.
 *  - Siempre se guarda en minusculas. Si no, "Gera" y "gera" serian dos cuentas distintas y
 *    quien entrara dependeria de como traia el teclado ese dia.
 */

const LARGO_MINIMO = 3;
const LARGO_MAXIMO = 32;
const PERMITIDO = /^[a-z0-9._-]+$/;

export type UsuarioInvalido = { ok: false; error: string };
export type UsuarioValido = { ok: true; username: string | null };

/**
 * Normaliza y revisa lo que se capturo en el formulario.
 *
 * Vacio es una respuesta valida: el usuario es opcional y quitarlo es tan legitimo como
 * ponerlo. Devuelve null en ese caso.
 */
export function normalizarUsuario(crudo: unknown): UsuarioInvalido | UsuarioValido {
  const texto = String(crudo ?? "").trim().toLowerCase();
  if (!texto) return { ok: true, username: null };

  if (texto.includes("@")) {
    return { ok: false, error: "El usuario no puede llevar arroba: eso es un correo." };
  }
  if (texto.length < LARGO_MINIMO) {
    return { ok: false, error: `El usuario debe tener al menos ${LARGO_MINIMO} caracteres.` };
  }
  if (texto.length > LARGO_MAXIMO) {
    return { ok: false, error: `El usuario no puede pasar de ${LARGO_MAXIMO} caracteres.` };
  }
  if (!PERMITIDO.test(texto)) {
    return {
      ok: false,
      error: "El usuario solo admite letras sin acento, numeros, punto, guion y guion bajo.",
    };
  }
  return { ok: true, username: texto };
}

/** Lo que se tecleo al entrar: se distingue un correo de un usuario por la arroba. */
export function esCorreo(identificador: string): boolean {
  return identificador.includes("@");
}
