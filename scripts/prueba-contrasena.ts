/**
 * Las reglas de una contrasena nueva.
 *
 * Se prueban aqui porque se aplican en cuatro caminos distintos (alta, reseteo al staff, cambio
 * propio y el formulario de edicion) y en los cuatro tienen que ser las mismas.
 */
import { revisarContrasenaNueva } from "@/lib/contrasena";

let mal = 0;

function aceptada(nueva: unknown, confirmacion: unknown, prohibidas: (string | null)[] = []) {
  const r = revisarContrasenaNueva(nueva, confirmacion, prohibidas);
  console.error(r.ok ? "  ok " : "  MAL", JSON.stringify(nueva), "->", r.ok ? "aceptada" : r.error);
  if (!r.ok) mal++;
}

function rechazada(
  nueva: unknown,
  confirmacion: unknown,
  pedazo: string,
  prohibidas: (string | null)[] = [],
) {
  const r = revisarContrasenaNueva(nueva, confirmacion, prohibidas);
  const bien = !r.ok && r.error.toLowerCase().includes(pedazo.toLowerCase());
  console.error(bien ? "  ok " : "  MAL", JSON.stringify(nueva), "->", r.ok ? "la acepto" : r.error);
  if (!bien) mal++;
}

console.error("Se aceptan:");
aceptada("abcdefgh", "abcdefgh");
aceptada("Tortilla.2026", "Tortilla.2026");
aceptada("con espacios ok", "con espacios ok");
aceptada("abcdefgh", "abcdefgh", ["Gerardo Lopez", "gera@correo.com", "gera"]);
// Parecerse no es ser: solo se rechaza la igualdad exacta.
aceptada("gera2026", "gera2026", ["gera"]);

console.error("\nSe rechazan por cortas o vacias:");
rechazada("", "", "captura");
rechazada(null, null, "captura");
rechazada("abcdefg", "abcdefg", "al menos 8");
rechazada("1234567", "1234567", "al menos 8");

console.error("\nSe rechazan porque no coinciden:");
rechazada("abcdefgh", "abcdefgi", "no coinciden");
rechazada("abcdefgh", "", "no coinciden");
rechazada("abcdefgh", "ABCDEFGH", "no coinciden");

console.error("\nSe rechazan porque son un dato visible:");
rechazada("Gerardo Lopez", "Gerardo Lopez", "ve cualquiera", ["Gerardo Lopez"]);
rechazada("gerardo lopez", "gerardo lopez", "ve cualquiera", ["Gerardo Lopez"]);
rechazada("gera@correo.com", "gera@correo.com", "ve cualquiera", [null, "gera@correo.com"]);
rechazada("gera.lopez", "gera.lopez", "ve cualquiera", ["gera.lopez"]);
rechazada("  Gerardo Lopez  ", "  Gerardo Lopez  ", "ve cualquiera", ["Gerardo Lopez  "]);

console.error("\nUn prohibido vacio no estorba:");
aceptada("abcdefgh", "abcdefgh", [null, "", "   "]);

console.error(mal === 0 ? "\nTodo bien." : `\n${mal} mal.`);
process.exit(mal === 0 ? 0 : 1);
