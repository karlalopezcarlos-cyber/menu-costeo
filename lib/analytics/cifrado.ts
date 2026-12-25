import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";

/**
 * Cifrado de las contrasenas de sistemas ajenos que Fondo guarda.
 *
 * La contrasena de Soft Restaurant Admin NO se puede guardar como las de Fondo. Las de Fondo van
 * con bcrypt, que es de ida nada mas: solo sirve para comprobar que alguien tecleo la correcta.
 * Esta hay que poder recuperarla, porque Fondo la tiene que teclear en el portal de ellos. Asi
 * que va cifrada, de ida y vuelta.
 *
 * La llave sale de AUTH_SECRET, que ya existe y ya es secreta. La consecuencia, escrita aqui
 * para que no sorprenda: si algun dia se rota AUTH_SECRET, estas contrasenas dejan de leerse y
 * hay que volver a capturarlas. Se descifran con un error claro, no con basura.
 *
 * Se eligio AES-256-GCM y no AES-CBC porque GCM ademas autentica: si alguien altera el texto
 * guardado en la base, descifrar falla en vez de devolver algo distinto en silencio.
 */

const SAL = "fondo.analytics.v1";
const PREFIJO = "v1";

function llave(): Buffer {
  const secreto = process.env.AUTH_SECRET;
  if (!secreto) {
    throw new Error("Falta AUTH_SECRET: sin esa variable no se pueden guardar contrasenas.");
  }
  return scryptSync(secreto, SAL, 32);
}

/** Devuelve "v1:<base64 de iv|tag|texto cifrado>". */
export function cifrar(texto: string): string {
  if (!texto) throw new Error("No hay nada que cifrar.");
  const iv = randomBytes(12);
  const cifrador = createCipheriv("aes-256-gcm", llave(), iv);
  const cuerpo = Buffer.concat([cifrador.update(texto, "utf8"), cifrador.final()]);
  const tag = cifrador.getAuthTag();
  return `${PREFIJO}:${Buffer.concat([iv, tag, cuerpo]).toString("base64")}`;
}

export function descifrar(guardado: string): string {
  const [version, cuerpoBase64] = guardado.split(":");
  if (version !== PREFIJO || !cuerpoBase64) {
    throw new Error("La contrasena guardada no tiene el formato esperado.");
  }
  const todo = Buffer.from(cuerpoBase64, "base64");
  const iv = todo.subarray(0, 12);
  const tag = todo.subarray(12, 28);
  const cuerpo = todo.subarray(28);

  const descifrador = createDecipheriv("aes-256-gcm", llave(), iv);
  descifrador.setAuthTag(tag);
  try {
    return Buffer.concat([descifrador.update(cuerpo), descifrador.final()]).toString("utf8");
  } catch {
    // Pasa si cambio AUTH_SECRET o si alguien toco el valor en la base. En los dos casos la
    // salida es la misma: hay que volver a capturar la contrasena.
    throw new Error("No se pudo leer la contrasena guardada. Hay que volver a capturarla.");
  }
}

/** Para ensenarla en pantalla sin ensenarla: lo que se ve en la pantalla de configuracion. */
export function tapada(texto: string): string {
  if (texto.length <= 2) return "••••";
  return texto[0] + "••••••" + texto[texto.length - 1];
}
