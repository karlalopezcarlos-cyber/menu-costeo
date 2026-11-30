/**
 * Las reglas del usuario para entrar.
 *
 * Importan dos: que nunca lleve arroba (si no, podria apuntar al correo de alguien mas) y que
 * siempre quede en minusculas (si no, "Gera" y "gera" serian dos cuentas).
 */
import { normalizarUsuario, esCorreo } from "@/lib/usuario-de-acceso";

let mal = 0;

function valido(crudo: unknown, esperado: string | null) {
  const r = normalizarUsuario(crudo);
  const got = r.ok ? r.username : `ERROR(${r.error})`;
  const bien = r.ok && r.username === esperado;
  console.error(bien ? "  ok " : "  MAL", JSON.stringify(crudo), "->", JSON.stringify(got));
  if (!bien) mal++;
}

function rechazado(crudo: unknown, pedazo: string) {
  const r = normalizarUsuario(crudo);
  const bien = !r.ok && r.error.toLowerCase().includes(pedazo.toLowerCase());
  console.error(bien ? "  ok " : "  MAL", JSON.stringify(crudo), "->", r.ok ? "lo acepto" : r.error);
  if (!bien) mal++;
}

console.error("Se aceptan:");
valido("gera", "gera");
valido("  Gera  ", "gera");
valido("GERA", "gera");
valido("gera.lopez", "gera.lopez");
valido("gera_lopez-2", "gera_lopez-2");
valido("abc", "abc");
valido("a".repeat(32), "a".repeat(32));
console.error("\nQueda sin usuario (es opcional):");
valido("", null);
valido("   ", null);
valido(null, null);
valido(undefined, null);

console.error("\nSe rechazan:");
rechazado("gera@correo.com", "arroba");
rechazado("@gera", "arroba");
rechazado("ab", "al menos");
rechazado("a".repeat(33), "no puede pasar");
rechazado("gera lopez", "solo admite");
rechazado("gerá", "solo admite");
rechazado("gera!", "solo admite");
rechazado("gera/lopez", "solo admite");

console.error("\nCorreo o usuario:");
for (const [texto, esperado] of [
  ["gera@correo.com", true],
  ["gera", false],
  ["gera.lopez", false],
] as [string, boolean][]) {
  const bien = esCorreo(texto) === esperado;
  console.error(bien ? "  ok " : "  MAL", texto, "->", esCorreo(texto) ? "correo" : "usuario");
  if (!bien) mal++;
}

console.error(mal === 0 ? "\nTodo bien." : `\n${mal} mal.`);
process.exit(mal === 0 ? 0 : 1);
