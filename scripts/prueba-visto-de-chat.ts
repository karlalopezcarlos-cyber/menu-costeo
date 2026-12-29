/**
 * El renglon de "Visto" de FondoChat.
 *
 * NO toca la base: `recadoDeVisto` es puro a proposito, para poder afirmarlo entero sin
 * inventar una conversacion en produccion. Se corre a mano:
 *
 *   npx --no-install tsx scripts/prueba-visto-de-chat.ts
 *
 * Lo que se afirma, y por que:
 *
 *  1. Solo habla de MIS mensajes. Debajo de uno del otro, "Visto" no significa nada.
 *  2. Leido es que la marca del otro alcance a mi ULTIMO mensaje, no al primero. Comparando
 *     contra el primero, mandar tres seguidos diria "Visto" en cuanto leyera uno.
 *  3. Sin leer dice DESDE CUANDO no se asoma. Es el dato que resuelve el caso real que lo
 *     origino: Gerardo escribio "no te llego?" porque el silencio de David se leia como falla
 *     del sistema, cuando el mensaje estaba entregado y David llevaba dos dias sin entrar.
 *  4. Quien nunca abrio se dice distinto de quien abrio y no ha vuelto: son dos cosas, y la
 *     primera no tiene fecha que ensenar.
 *  5. En el grupo se cuenta cuantos, y NUNCA "3 de 5": pertenecer al grupo se calcula y la fila
 *     de lectura no nace hasta que alguien lo abre, asi que el total no se puede afirmar.
 *  6. Un mensaje mio borrado no cuenta como el ultimo. La lapida no es un mensaje que leer.
 */
import { recadoDeVisto, type Globito } from "../lib/chat/visto";

let ok = 0;
const fallas: string[] = [];
function afirmar(condicion: boolean, mensaje: string) {
  if (condicion) ok++;
  else fallas.push(mensaje);
}

const AYER = new Date("2026-12-27T10:00:00.000Z");
const HOY = new Date("2026-12-29T18:40:00.000Z");
const DESPUES = new Date("2026-12-29T19:00:00.000Z");

const mio = (cuando: Date, borrado = false): Globito => ({ mio: true, cuando, borrado });
const suyo = (cuando: Date): Globito => ({ mio: false, cuando, borrado: false });

function main() {
  // --- 1. Sin mensajes mios, no hay nada que decir -------------------------------------------
  afirmar(
    recadoDeVisto([], [], false) === null,
    "dijo algo en una conversacion vacia",
  );
  afirmar(
    recadoDeVisto([suyo(AYER)], [{ nombre: "David", hasta: HOY }], false) === null,
    "puso 'Visto' debajo de un mensaje que no es mio",
  );

  // --- 2. Alcanza a mi ultimo mensaje, no al primero -----------------------------------------
  const tresMios = [mio(AYER), mio(HOY), mio(DESPUES)];
  afirmar(
    recadoDeVisto(tresMios, [{ nombre: "David", hasta: HOY }], false)?.startsWith("Sin leer") ===
      true,
    "dijo 'Visto' cuando el otro solo alcanzo el segundo de mis tres mensajes",
  );
  afirmar(
    recadoDeVisto(tresMios, [{ nombre: "David", hasta: DESPUES }], false)?.startsWith("Visto ") ===
      true,
    "no dijo 'Visto' cuando el otro ya alcanzo mi ultimo mensaje",
  );

  // Justo en la raya: leyo exactamente hasta la hora de mi mensaje. Cuenta como leido.
  afirmar(
    recadoDeVisto([mio(HOY)], [{ nombre: "David", hasta: HOY }], false)?.startsWith("Visto ") ===
      true,
    "no conto como leido una marca exactamente igual a la hora del mensaje",
  );

  // --- 3 y 4. Sin leer: con fecha y sin fecha ------------------------------------------------
  const sinLeerConFecha = recadoDeVisto([mio(HOY)], [{ nombre: "David", hasta: AYER }], false);
  afirmar(
    sinLeerConFecha?.includes("no abre esta conversacion desde") === true,
    `no dijo desde cuando no se asoma: "${sinLeerConFecha}"`,
  );
  afirmar(
    sinLeerConFecha?.includes("27") === true,
    `no trae la fecha de la ultima vez que abrio: "${sinLeerConFecha}"`,
  );

  const nuncaAbrio = recadoDeVisto([mio(HOY)], [], false);
  afirmar(
    nuncaAbrio === "Sin leer · nunca ha abierto esta conversacion",
    `trato igual a quien nunca abrio que a quien ya no vuelve: "${nuncaAbrio}"`,
  );

  // --- 5. El grupo cuenta cabezas y no inventa denominador -----------------------------------
  const enElGrupo = recadoDeVisto(
    [mio(HOY)],
    [
      { nombre: "David", hasta: DESPUES },
      { nombre: "Sergio", hasta: DESPUES },
      { nombre: "Ana", hasta: AYER },
    ],
    true,
  );
  afirmar(enElGrupo === "Visto por 2", `en el grupo dijo "${enElGrupo}" en vez de "Visto por 2"`);
  afirmar(
    enElGrupo?.includes(" de ") !== true,
    `el grupo invento un denominador que no se puede afirmar: "${enElGrupo}"`,
  );
  afirmar(
    recadoDeVisto([mio(HOY)], [{ nombre: "Ana", hasta: AYER }], true) === "Sin leer",
    "en el grupo, con nadie que haya alcanzado el mensaje, no dijo 'Sin leer'",
  );

  // --- 6. Un mensaje mio borrado no es el ultimo ---------------------------------------------
  // Escribi a las 10, luego a las 19 y lo borre. Lo que el otro tiene que haber leido son las 10.
  const conLapida = [mio(AYER), mio(DESPUES, true)];
  afirmar(
    recadoDeVisto(conLapida, [{ nombre: "David", hasta: HOY }], false)?.startsWith("Visto ") ===
      true,
    "conto un mensaje borrado como el ultimo, asi que el 'Visto' nunca iba a llegar",
  );

  console.log(`\n${ok} afirmaciones pasaron.`);
  if (fallas.length > 0) {
    console.log(`\n${fallas.length} FALLARON:`);
    for (const f of fallas) console.log(`  - ${f}`);
    process.exitCode = 1;
  } else {
    console.log("Todo bien.");
  }
}

main();
