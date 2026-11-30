/**
 * Las reglas de una contrasena nueva.
 *
 * Viven aparte de las acciones porque se aplican en cuatro lugares distintos —al dar de alta a
 * alguien, al resetearle la contrasena, al cambiar la propia y al cambiarla desde el formulario
 * de edicion— y en los cuatro tienen que ser las mismas. Aparte, asi se pueden probar sin base
 * de datos (ver scripts/prueba-contrasena.ts).
 */

export const LARGO_MINIMO_CONTRASENA = 8;

export type ContrasenaInvalida = { ok: false; error: string };
export type ContrasenaValida = { ok: true; contrasena: string };

/**
 * Revisa una contrasena nueva contra su confirmacion.
 *
 * Se pide dos veces porque casi nunca la captura quien la va a teclear: si la duena se equivoca
 * al darla de alta, el staff se queda afuera y nadie sabe por que —no hay forma de ver la
 * contrasena guardada, solo de volver a ponerla—. Un dedazo en la confirmacion cuesta un
 * segundo; uno en la unica captura cuesta una llamada.
 *
 * `prohibidas` son los textos que cualquiera ve en la tabla de usuarios: el nombre, el correo y
 * el usuario. Si la contrasena es uno de ellos, no es una contrasena.
 */
export function revisarContrasenaNueva(
  cruda: unknown,
  confirmacion: unknown,
  prohibidas: (string | null | undefined)[] = [],
): ContrasenaInvalida | ContrasenaValida {
  const contrasena = String(cruda ?? "");

  if (!contrasena) {
    return { ok: false, error: "Captura la contrasena nueva." };
  }
  if (contrasena.length < LARGO_MINIMO_CONTRASENA) {
    return {
      ok: false,
      error: `La contrasena debe tener al menos ${LARGO_MINIMO_CONTRASENA} caracteres.`,
    };
  }
  if (String(confirmacion ?? "") !== contrasena) {
    return { ok: false, error: "Las dos contrasenas no coinciden. Vuelve a capturarlas." };
  }

  // La comparacion va con los extremos recortados de los dos lados: "  Gerardo Lopez  " es una
  // contrasena distinta de "Gerardo Lopez" para la base, pero igual de facil de adivinar. Lo que
  // se guarda sigue siendo lo que se tecleo, espacios incluidos; esto solo decide si pasa.
  const comparable = contrasena.trim().toLowerCase();

  for (const prohibida of prohibidas) {
    const texto = String(prohibida ?? "").trim().toLowerCase();
    if (texto && texto === comparable) {
      return {
        ok: false,
        error:
          "La contrasena no puede ser el nombre, el correo ni el usuario: esos tres los ve cualquiera en la tabla.",
      };
    }
  }

  return { ok: true, contrasena };
}
