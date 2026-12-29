/**
 * El "En linea" de FondoChat.
 *
 * Dos partes. La pura --cuando se prende el punto y que dice el renglon-- no toca la base y se
 * afirma con la hora inyectada, que es la unica forma de probar algo que depende del reloj sin
 * quedarse esperando. La otra ESCRIBE en produccion para comprobar el candado del latido, y se
 * deshace: corre dentro de una transaccion que se revienta a proposito al final.
 *
 *   npx --no-install tsx --env-file=.env scripts/prueba-presencia-de-chat.ts
 *
 * Lo que se afirma, y por que:
 *
 *  1. El punto se apaga SOLO. Nadie avisa cuando cierra la pestania, asi que la unica forma de
 *     que no se quede prendido para siempre es que caduque. Si esto falla, el punto verde
 *     miente, y un punto verde que miente es peor que no tenerlo.
 *  2. La vigencia es MAS LARGA que el reloj que la alimenta (15 s). Si fuera mas corta, el punto
 *     parpadearia entre latido y latido de alguien que esta ahi sentado.
 *  3. Marca nula no dice nada. El campo nacio hoy: afirmar "nunca ha entrado" de alguien que
 *     entra todos los dias seria la mentira mas facil de creer.
 *  4. El tiempo se redacta en la unidad que se entiende: minutos, horas, dias, y pasada la
 *     semana una fecha. "Activo hace 23 dias" obliga a hacer la resta de cabeza.
 *  5. EL CANDADO DEL LATIDO, contra la base de verdad: dos seniales seguidas escriben UNA sola
 *     vez. Es lo que vuelve gratis a la presencia; sin el, son 25 personas escribiendo cada dos
 *     segundos todo el dia sobre la misma tabla.
 */
import { prisma } from "../lib/prisma";
import { LATIDO, VIGENCIA, enLinea, marcarVisto, textoDePresencia } from "../lib/chat/presencia";

let ok = 0;
const fallas: string[] = [];
function afirmar(condicion: boolean, mensaje: string) {
  if (condicion) ok++;
  else fallas.push(mensaje);
}

const SE_REVIENTA = "rollback a proposito";
type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

async function sinDejarRastro(fn: (tx: Tx) => Promise<void>) {
  try {
    await prisma.$transaction(
      async (tx) => {
        await fn(tx);
        throw new Error(SE_REVIENTA);
      },
      { timeout: 180_000, maxWait: 20_000 },
    );
  } catch (e) {
    if (!(e instanceof Error) || e.message !== SE_REVIENTA) throw e;
  }
}

const AHORA = new Date("2026-12-29T18:00:00.000Z");
const haceSegundos = (s: number) => new Date(AHORA.getTime() - s * 1000);
const haceMinutos = (m: number) => haceSegundos(m * 60);

function probarLoPuro() {
  // --- 1 y 2. Se prende y se apaga solo ------------------------------------------------------
  afirmar(enLinea(haceSegundos(1), AHORA), "no prendio el punto de alguien visto hace 1 segundo");
  afirmar(
    enLinea(haceSegundos(20), AHORA),
    "apago el punto entre dos latidos del reloj del menu: va a parpadear",
  );
  afirmar(
    !enLinea(haceMinutos(5), AHORA),
    "dejo el punto prendido cinco minutos despues: el punto verde estaria mintiendo",
  );
  afirmar(!enLinea(null, AHORA), "prendio el punto de alguien sin marca");
  afirmar(
    VIGENCIA > 15_000,
    `la vigencia (${VIGENCIA} ms) no le gana al reloj del menu (15 s): el punto va a parpadear`,
  );

  // --- 3. La marca nula no afirma nada -------------------------------------------------------
  afirmar(
    textoDePresencia(null, AHORA) === null,
    "invento un texto para quien no tiene marca: el campo nacio hoy, eso no es 'nunca entra'",
  );

  // --- 4. La unidad que se entiende ----------------------------------------------------------
  afirmar(
    textoDePresencia(haceSegundos(10), AHORA) === "En linea",
    "no dijo 'En linea' de alguien visto hace 10 segundos",
  );
  afirmar(
    textoDePresencia(haceMinutos(3), AHORA) === "Activo hace 3 minutos",
    `a los 3 minutos dijo "${textoDePresencia(haceMinutos(3), AHORA)}"`,
  );
  // Recien caducado: pasaron 91 segundos, o sea 1 minuto redondeando para abajo. Nunca "hace 0".
  afirmar(
    textoDePresencia(haceSegundos(91), AHORA) === "Activo hace 1 minuto",
    `recien caducado dijo "${textoDePresencia(haceSegundos(91), AHORA)}" y deberia decir 1 minuto`,
  );
  afirmar(
    textoDePresencia(haceMinutos(60), AHORA) === "Activo hace 1 hora",
    `a la hora dijo "${textoDePresencia(haceMinutos(60), AHORA)}"`,
  );
  afirmar(
    textoDePresencia(haceMinutos(60 * 26), AHORA) === "Activo hace 1 dia",
    `a las 26 horas dijo "${textoDePresencia(haceMinutos(60 * 26), AHORA)}"`,
  );
  // Pasada la semana se da la fecha: contar 23 dias de cabeza no le sirve a nadie.
  const viejo = textoDePresencia(haceMinutos(60 * 24 * 23), AHORA);
  afirmar(
    viejo?.startsWith("Activo el ") === true && !viejo.includes("23"),
    `pasada la semana deberia dar la fecha y dijo "${viejo}"`,
  );
}

async function probarElCandado() {
  const alguien = await prisma.user.findFirst({
    where: { isActive: true },
    select: { id: true, name: true, email: true, lastSeenAt: true },
    orderBy: { createdAt: "asc" },
  });
  if (!alguien) throw new Error("No hay ni un usuario activo con el cual probar.");
  console.log(`Probando el candado del latido sobre ${alguien.name ?? alguien.email}`);

  await sinDejarRastro(async (tx) => {
    const leer = async () =>
      (await tx.user.findUnique({ where: { id: alguien.id }, select: { lastSeenAt: true } }))
        ?.lastSeenAt ?? null;

    // Primera senial: la marca queda vieja a proposito, para que la siguiente tenga que decidir.
    const hace2Minutos = new Date(Date.now() - 2 * 60_000);
    await marcarVisto(tx, alguien.id, hace2Minutos);
    const primera = await leer();
    afirmar(
      primera !== null && Math.abs(primera.getTime() - hace2Minutos.getTime()) < 1000,
      "la primera senial de vida no se guardo",
    );

    // Segunda senial inmediata: el candado de un minuto tiene que dejarla pasar de largo.
    await marcarVisto(tx, alguien.id, new Date(hace2Minutos.getTime() + 5_000));
    const segunda = await leer();
    afirmar(
      segunda?.getTime() === primera?.getTime(),
      "escribio dos veces seguidas: el candado del latido no esta frenando nada",
    );

    // Pasado el latido, si se mueve.
    const despues = new Date(hace2Minutos.getTime() + LATIDO + 5_000);
    await marcarVisto(tx, alguien.id, despues);
    const tercera = await leer();
    afirmar(
      tercera !== null && Math.abs(tercera.getTime() - despues.getTime()) < 1000,
      "no actualizo la marca una vez pasado el latido: el punto se quedaria apagado",
    );
  });

  const despuesDeTodo = await prisma.user.findUnique({
    where: { id: alguien.id },
    select: { lastSeenAt: true },
  });
  afirmar(
    (despuesDeTodo?.lastSeenAt?.getTime() ?? null) === (alguien.lastSeenAt?.getTime() ?? null),
    "la prueba dejo rastro: la marca de esa persona no quedo como estaba",
  );
}

async function main() {
  probarLoPuro();
  console.log(`Lo puro: ${ok} afirmaciones pasaron.`);

  await probarElCandado();

  console.log(`\n${ok} afirmaciones pasaron.`);
  if (fallas.length > 0) {
    console.log(`\n${fallas.length} FALLARON:`);
    for (const f of fallas) console.log(`  - ${f}`);
    process.exitCode = 1;
  } else {
    console.log("Todo bien.");
  }
}

main().finally(() => prisma.$disconnect());
