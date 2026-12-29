/**
 * FondoChat: una conversacion directa es de DOS PERSONAS, no de una sucursal.
 *
 * ESCRIBE, pero no deja nada: todo corre dentro de una transaccion que se revienta a proposito
 * al final, y los ayudantes reciben el cliente de ESA transaccion. Se corre a mano:
 *
 *   npx --no-install tsx --env-file=.env scripts/prueba-chat-sin-sucursal.ts
 *
 * La gente de la prueba se inventa aqui adentro y se va con el rollback: no se le abre, ni se
 * le lee, ni se le toca la conversacion a nadie de verdad.
 *
 * Lo que se afirma, y por que:
 *
 *  1. LA MISMA PAREJA, LA MISMA CONVERSACION, desde cualquier sucursal. Es el arreglo entero:
 *     atada a la sucursal, Gerardo y David acabaron con dos hilos de ocho mensajes cada uno sin
 *     saberlo, y cada quien veia la mitad segun que sucursal tuviera elegida arriba.
 *  2. Lo escrito en una sucursal se lee desde la otra. Que el hilo sea el mismo no sirve de
 *     nada si la bandeja no lo ensenia al cambiar de local.
 *  3. EL GRUPO SIGUE SIENDO DE SU SUCURSAL. Es el limite del cambio y el que mas importa: si se
 *     desatara tambien, la gente de Villasur leeria lo que se dice en Jardines.
 *  4. Alcanzo a quien comparte CUALQUIERA de mis sucursales, y a nadie mas. Una pareja que no
 *     comparte ninguna no puede abrir conversacion, aunque sean del mismo negocio.
 *  5. La puerta sigue cerrada: un tercero no abre una directa ajena aunque sepa el id.
 */
import { prisma } from "../lib/prisma";
import { cargarBandeja, alcanzable } from "../lib/chat/conversaciones";
import { abrirDirecta, asegurarGrupo, mandarMensaje } from "../lib/chat/mensajes";
import { genteQueAlcanzo } from "../lib/gente/sucursal";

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

async function main() {
  // Un negocio con DOS sucursales: sin eso no hay nada que probar.
  const org = await prisma.organization.findFirst({
    where: { sucursales: { some: {} } },
    select: {
      id: true,
      name: true,
      sucursales: { select: { id: true, name: true }, orderBy: { name: "asc" } },
    },
    orderBy: { name: "asc" },
  });
  const conDos = org && org.sucursales.length >= 2 ? org : await conDosSucursales();
  if (!conDos) throw new Error("No hay ningun negocio con dos sucursales para probar.");
  const [sucA, sucB] = conDos.sucursales;
  console.log(`Probando en ${conDos.name}: ${sucA.name} y ${sucB.name}`);

  const mensajesAntes = await prisma.mensaje.count();

  await sinDejarRastro(async (tx) => {
    const sello = `prueba-${Date.now()}`;
    const inventar = async (nombre: string, sucursales: string[]) => {
      const u = await tx.user.create({
        data: {
          email: `${sello}-${nombre}@prueba.local`,
          hashedPassword: "x",
          name: `PRUEBA ${nombre}`,
          role: "STAFF",
          organizationId: conDos.id,
          organizaciones: { create: [{ organizationId: conDos.id }] },
          sucursales: { create: sucursales.map((id) => ({ sucursalId: id })) },
        },
        select: { id: true },
      });
      return u.id;
    };

    // Ana y Beto trabajan en LAS DOS. Carla solo en la segunda.
    const ana = await inventar("ana", [sucA.id, sucB.id]);
    const beto = await inventar("beto", [sucA.id, sucB.id]);
    const carla = await inventar("carla", [sucB.id]);
    const dina = await inventar("dina", [sucA.id]);

    const anaEnA = { organizationId: conDos.id, sucursalId: sucA.id, userId: ana };
    const anaEnB = { organizationId: conDos.id, sucursalId: sucB.id, userId: ana };
    const betoEnB = { organizationId: conDos.id, sucursalId: sucB.id, userId: beto };

    // --- 1. La misma pareja, la misma conversacion --------------------------------------------
    const desdeA = await abrirDirecta(tx, anaEnA, beto);
    const desdeB = await abrirDirecta(tx, anaEnB, beto);
    afirmar(!desdeA.error && !!desdeA.id, `no se pudo abrir desde ${sucA.name}: ${desdeA.error}`);
    afirmar(
      desdeA.id === desdeB.id,
      "cambiar de sucursal estreno OTRA conversacion con la misma persona: el hilo se vuelve a partir",
    );

    // --- 2. Lo escrito en una se lee desde la otra --------------------------------------------
    await mandarMensaje(tx, anaEnA, { conversacionId: desdeA.id!, texto: "uno" });
    const bandejaB = await cargarBandeja(anaEnB, tx);
    const hilo = bandejaB.conversaciones.find((c) => c.id === desdeA.id);
    afirmar(
      !!hilo,
      `la conversacion abierta en ${sucA.name} no sale en la bandeja de ${sucB.name}`,
    );

    // Y para el otro llega como no leido, este donde este.
    await mandarMensaje(tx, anaEnA, { conversacionId: desdeA.id!, texto: "dos" });
    const bandejaDeBeto = await cargarBandeja(betoEnB, tx);
    const paraBeto = bandejaDeBeto.conversaciones.find((c) => c.id === desdeA.id);
    afirmar(
      paraBeto?.sinLeer === 2,
      `a Beto, parado en la otra sucursal, le llegaron ${paraBeto?.sinLeer} sin leer en vez de 2`,
    );

    // --- 3. El grupo SIGUE siendo de su sucursal ----------------------------------------------
    const grupoA = await asegurarGrupo(tx, anaEnA);
    const grupoB = await asegurarGrupo(tx, anaEnB);
    afirmar(
      grupoA !== grupoB,
      "el grupo se desato de la sucursal: Villasur estaria leyendo lo que se dice en Jardines",
    );
    const bandejaEnB = await cargarBandeja(anaEnB, tx);
    afirmar(
      !bandejaEnB.conversaciones.some((c) => c.id === grupoA),
      `el grupo de ${sucA.name} aparece estando en ${sucB.name}`,
    );
    afirmar(
      bandejaEnB.conversaciones.some((c) => c.id === grupoB),
      `el grupo de ${sucB.name} no aparece estando en ${sucB.name}`,
    );
    afirmar(
      (await alcanzable(tx, anaEnB, grupoA)) === null,
      `se alcanza el grupo de ${sucA.name} desde ${sucB.name}`,
    );

    // --- 4. A quien alcanzo -------------------------------------------------------------------
    const alcanceDeCarla = await genteQueAlcanzo(conDos.id, carla, tx);
    afirmar(
      alcanceDeCarla.some((g) => g.id === ana),
      "Carla no alcanza a Ana, con quien comparte la segunda sucursal",
    );
    afirmar(
      !alcanceDeCarla.some((g) => g.id === dina),
      "Carla alcanza a Dina sin compartir una sola sucursal con ella",
    );
    const entreExtranias = await abrirDirecta(
      tx,
      { organizationId: conDos.id, sucursalId: sucB.id, userId: carla },
      dina,
    );
    afirmar(
      !!entreExtranias.error,
      "dejo abrir conversacion entre dos personas que no comparten ninguna sucursal",
    );

    // --- 5. La puerta sigue cerrada -----------------------------------------------------------
    afirmar(
      (await alcanzable(tx, { organizationId: conDos.id, sucursalId: sucB.id, userId: carla }, desdeA.id!)) ===
        null,
      "un tercero alcanzo una conversacion directa ajena sabiendo el id",
    );
  });

  const mensajesDespues = await prisma.mensaje.count();
  afirmar(
    mensajesDespues === mensajesAntes,
    `la prueba dejo rastro: habia ${mensajesAntes} mensajes y quedaron ${mensajesDespues}`,
  );
  const colados = await prisma.user.count({ where: { email: { contains: "@prueba.local" } } });
  afirmar(colados === 0, `quedaron ${colados} usuarios de prueba en la base`);

  console.log(`\n${ok} afirmaciones pasaron.`);
  if (fallas.length > 0) {
    console.log(`\n${fallas.length} FALLARON:`);
    for (const f of fallas) console.log(`  - ${f}`);
    process.exitCode = 1;
  } else {
    console.log("Todo bien.");
  }
}

async function conDosSucursales() {
  const orgs = await prisma.organization.findMany({
    select: { id: true, name: true, sucursales: { select: { id: true, name: true } } },
  });
  return orgs.find((o) => o.sucursales.length >= 2) ?? null;
}

main().finally(() => prisma.$disconnect());
