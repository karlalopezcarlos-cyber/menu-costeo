import { caeEnPeriodoCerrado, mensajeDePeriodoCerrado } from "../lib/cierres";
import { hasPermission, PERMISSION_DEFS } from "../lib/permissions";

let fallas = 0;

function ok(nombre: string, obtenido: unknown, esperado: unknown) {
  const bien = JSON.stringify(obtenido) === JSON.stringify(esperado);
  if (!bien) fallas++;
  console.log(`  ${bien ? "ok " : "FALLA"}  ${nombre} -> ${JSON.stringify(obtenido)}`);
  if (!bien) console.log(`         esperaba ${JSON.stringify(esperado)}`);
}

const dia = (s: string) => new Date(`${s}T00:00:00.000Z`);

console.log("\n== El dia del cierre queda CERRADO, el siguiente abierto");
const candado = dia("2026-11-30");
ok("el 29 de noviembre", caeEnPeriodoCerrado(dia("2026-11-29"), candado), true);
ok("el 30 de noviembre, el dia del cierre", caeEnPeriodoCerrado(dia("2026-11-30"), candado), true);
ok("el 1 de diciembre", caeEnPeriodoCerrado(dia("2026-12-01"), candado), false);
ok("el 21 de diciembre", caeEnPeriodoCerrado(dia("2026-12-21"), candado), false);

console.log("\n== Sin candado no hay nada cerrado: la app se comporta como antes");
ok("una fecha de 2019", caeEnPeriodoCerrado(dia("2019-01-01"), null), false);
ok("hoy", caeEnPeriodoCerrado(new Date(), null), false);

console.log("\n== Acepta la fecha como texto, que es como llega de un <input type=date>");
ok("texto del dia del cierre", caeEnPeriodoCerrado("2026-11-30", candado), true);
ok("texto del dia siguiente", caeEnPeriodoCerrado("2026-12-01", candado), false);

console.log("\n== La hora no cambia el dia (el servidor corre en UTC, Mexico va atras)");
// Una compra guardada a las 23:30 UTC del 30 sigue siendo del 30 y sigue cerrada.
ok("30 de noviembre 23:30 UTC", caeEnPeriodoCerrado(new Date("2026-11-30T23:30:00.000Z"), candado), true);
ok("1 de diciembre 00:30 UTC", caeEnPeriodoCerrado(new Date("2026-12-01T00:30:00.000Z"), candado), false);

console.log("\n== El mensaje dice las dos fechas, que es lo que se necesita para corregir");
const msg = mensajeDePeriodoCerrado("La compra", dia("2026-11-15"), candado);
ok("trae la fecha del movimiento", msg.includes("15/11/2026"), true);
ok("trae la fecha del cierre", msg.includes("30/11/2026"), true);
ok("dice como salir", msg.includes("reabrir"), true);

console.log("\n== Quien puede cerrar un periodo");
const sinNada: never[] = [];
ok("el dueño, sin marcarle nada", hasPermission("OWNER", sinNada, "CLOSE_PERIOD"), true);
ok("el superadmin", hasPermission("SUPERADMIN", sinNada, "CLOSE_PERIOD"), true);
// La que importa: el encargado tiene TODOS los permisos finos por su rol, pero este no se
// hereda. Si esta prueba empieza a dar true, cerrar periodos se le dio a todo encargado sin
// que nadie lo decidiera.
ok("el encargado, sin marcarle nada", hasPermission("MANAGER", sinNada, "CLOSE_PERIOD"), false);
ok("el encargado, marcandoselo", hasPermission("MANAGER", ["CLOSE_PERIOD"], "CLOSE_PERIOD"), true);
ok("un staff, sin marcarle nada", hasPermission("STAFF", sinNada, "CLOSE_PERIOD"), false);
ok("un staff, marcandoselo", hasPermission("STAFF", ["CLOSE_PERIOD"], "CLOSE_PERIOD"), true);

console.log("\n== Los permisos normales si los hereda el encargado");
ok(
  "descargar el Estado de Resultados, sin marcarselo",
  hasPermission("MANAGER", sinNada, "EXPORT_INCOME_STATEMENT"),
  true,
);

console.log("\n== El permiso sale en la lista que se marca en Usuarios");
const def = PERMISSION_DEFS.find((p) => p.key === "CLOSE_PERIOD");
ok("esta en la lista", Boolean(def), true);
ok("marcado como que no se hereda", def?.soloExplicito, true);

console.log(fallas === 0 ? "\ntodo bien" : `\n${fallas} fallas`);
process.exit(fallas === 0 ? 0 : 1);
