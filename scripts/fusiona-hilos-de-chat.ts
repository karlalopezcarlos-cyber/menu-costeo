/**
 * Junta los hilos repetidos de FondoChat: una pareja, una sola conversacion.
 *
 * La migracion 20261229234500_chat_sin_sucursal ya hizo esto una vez. Esto existe porque hay
 * una ventana en la que vuelve a pasar: la migracion se aplica ANTES del push --asi se trabaja
 * aqui-- y en lo que el deploy levanta, el codigo viejo sigue amarrando cada conversacion a la
 * sucursal y estrenando hilo cuando alguien cambia de local. Paso: a las 20:08 del 29 de
 * diciembre nacio uno nuevo, media hora despues de que la migracion fusionara los anteriores.
 *
 * Se puede correr las veces que haga falta. Si no hay nada repetido, no escribe nada.
 *
 *   npx --no-install tsx --env-file=.env scripts/fusiona-hilos-de-chat.ts            (solo mira)
 *   npx --no-install tsx --env-file=.env scripts/fusiona-hilos-de-chat.ts --aplicar
 *
 * NO borra un solo mensaje: los muda al hilo mas viejo de la pareja, que es el que la gente
 * tiene abierto. De la marca de lectura se queda con la MAS ADELANTADA de las dos; con la del
 * hilo ganador, a alguien le reapareceria como no leido algo que ya habia leido en el otro.
 *
 * No lee el texto de ningun mensaje: son conversaciones privadas y para esto no hace falta.
 */
import { prisma } from "../lib/prisma";

const APLICAR = process.argv.includes("--aplicar");

async function main() {
  const directas = await prisma.conversacion.findMany({
    where: { esGrupo: false },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      createdAt: true,
      organizationId: true,
      sucursal: { select: { name: true } },
      participantes: {
        select: { userId: true, lastReadAt: true, user: { select: { name: true, email: true } } },
      },
      _count: { select: { mensajes: true } },
    },
  });

  // La pareja es el CONJUNTO de participantes: es lo que de verdad identifica una directa.
  const porPareja = new Map<string, typeof directas>();
  for (const c of directas) {
    if (c.participantes.length === 0) continue;
    const clave = `${c.organizationId}|${c.participantes.map((p) => p.userId).sort().join("+")}`;
    porPareja.set(clave, [...(porPareja.get(clave) ?? []), c]);
  }

  const repetidas = [...porPareja.values()].filter((hilos) => hilos.length > 1);
  if (repetidas.length === 0) {
    console.log("No hay hilos repetidos. Nada que hacer.");
    return;
  }

  console.log(`Parejas con el hilo partido: ${repetidas.length}\n`);
  for (const hilos of repetidas) {
    const quienes = hilos[0].participantes
      .map((p) => p.user.name?.trim() || p.user.email)
      .join(" + ");
    // Gana el mas viejo: es el que la gente tiene abierto y el que trae la historia.
    const [gana, ...pierden] = hilos;
    console.log(`${quienes}`);
    console.log(
      `   SE QUEDA: el de ${gana.createdAt.toISOString().slice(0, 16).replace("T", " ")} ` +
      `(${gana.sucursal?.name ?? "sin sucursal"}) con ${gana._count.mensajes} mensajes`,
    );
    for (const p of pierden) {
      console.log(
        `   se muda:  el de ${p.createdAt.toISOString().slice(0, 16).replace("T", " ")} ` +
        `(${p.sucursal?.name ?? "sin sucursal"}) con ${p._count.mensajes} mensajes`,
      );
    }
    const total = hilos.reduce((s, h) => s + h._count.mensajes, 0);
    console.log(`   queda un hilo con ${total} mensajes\n`);
  }

  if (!APLICAR) {
    console.log("Esto fue solo mirar. Para hacerlo: --aplicar");
    return;
  }

  let mudados = 0;
  let cerrados = 0;
  for (const hilos of repetidas) {
    const [gana, ...pierden] = hilos;
    await prisma.$transaction(async (tx) => {
      for (const pierde of pierden) {
        const { count } = await tx.mensaje.updateMany({
          where: { conversacionId: pierde.id },
          data: { conversacionId: gana.id },
        });
        mudados += count;

        // La marca mas adelantada de las dos.
        for (const suya of pierde.participantes) {
          if (!suya.lastReadAt) continue;
          await tx.conversacionParticipante.updateMany({
            where: {
              conversacionId: gana.id,
              userId: suya.userId,
              OR: [{ lastReadAt: null }, { lastReadAt: { lt: suya.lastReadAt } }],
            },
            data: { lastReadAt: suya.lastReadAt },
          });
        }

        // Sus filas de participante se van con el, por la cascada.
        await tx.conversacion.delete({ where: { id: pierde.id } });
        cerrados++;
      }

      // Y ya fusionado, el que queda suelta su sucursal si todavia la traia.
      await tx.conversacion.updateMany({
        where: { id: gana.id, sucursalId: { not: null } },
        data: { sucursalId: null },
      });
    });
  }

  console.log(`Listo: ${mudados} mensajes mudados, ${cerrados} hilos repetidos cerrados.`);

  const quedan = await prisma.conversacion.count({
    where: { esGrupo: false, sucursalId: { not: null } },
  });
  console.log(`Directas que todavia traen sucursal: ${quedan}`);
}

main().finally(() => prisma.$disconnect());
