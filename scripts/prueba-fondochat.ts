/**
 * FondoChat: que no se salga de la sucursal, que el numerito cuadre, y que borrar borre.
 *
 * ESCRIBE Y SE DESHACE. Cada escenario vive dentro de una transaccion que al final se
 * revienta a proposito, asi que corre contra produccion sin dejar nada. Al terminar se
 * pregunta POR ID --nunca por nombre: en SQL el guion bajo es comodin-- que no quedo nada.
 *
 * Cada escenario abre su propia transaccion: en Postgres un comando que falla aborta la
 * transaccion entera, asi que compartir una haria que la primera caida tumbara a las demas.
 *
 *   npx --no-install tsx --env-file=.env scripts/prueba-fondochat.ts
 */
import { prisma } from "../lib/prisma";
import {
  CORTE_DE_MENSAJES_EN_DIAS,
  cargarBandeja,
  leerConversacion,
  mensajesSinLeer,
  type Quien,
} from "../lib/chat/conversaciones";
import {
  abrirDirecta,
  asegurarGrupo,
  barrerVencidos,
  borrarMensaje,
  mandarMensaje,
  marcarLeido,
} from "../lib/chat/mensajes";

const REVENTAR = "ROLLBACK A PROPOSITO";

let fallas = 0;
function ok(condicion: boolean, mensaje: string) {
  if (condicion) {
    console.log(`  ok   ${mensaje}`);
    return;
  }
  fallas += 1;
  console.log(`  FALLA ${mensaje}`);
}

const creados = { conversaciones: [] as string[], usuarios: [] as string[], mensajes: [] as string[] };

async function enTransaccion(nombre: string, cuerpo: (tx: never) => Promise<void>) {
  console.log(`\n${nombre}`);
  try {
    await prisma.$transaction(async (tx) => {
      await cuerpo(tx as never);
      throw new Error(REVENTAR);
    });
  } catch (error) {
    if (!(error instanceof Error) || error.message !== REVENTAR) throw error;
  }
}

async function usuarioDePrueba(
  tx: never,
  organizationId: string,
  sucursalId: string,
  etiqueta: string,
) {
  const cliente = tx as unknown as typeof prisma;
  const user = await cliente.user.create({
    data: {
      email: `prueba-chat-${etiqueta}-${Date.now()}@ejemplo.invalido`,
      hashedPassword: "no-sirve-para-entrar",
      name: `Chat ${etiqueta}`,
      role: "STAFF",
      organizationId,
      organizaciones: { create: { organizationId } },
      sucursales: { create: { sucursalId } },
    },
    select: { id: true },
  });
  creados.usuarios.push(user.id);
  return user.id;
}

async function main() {
  const sucursal = await prisma.sucursal.findFirst({
    where: { isActive: true, userAccess: { some: {} } },
    orderBy: { name: "asc" },
    select: { id: true, name: true, organizationId: true },
  });
  if (!sucursal) throw new Error("No hay una sucursal con gente asignada.");
  const otra = await prisma.sucursal.findFirst({
    where: { isActive: true, id: { not: sucursal.id }, organizationId: sucursal.organizationId },
    select: { id: true, name: true },
  });
  if (!otra) throw new Error("Hace falta una segunda sucursal del mismo negocio.");

  console.log(`Sucursal: ${sucursal.name}   La de al lado: ${otra.name}`);
  console.log(`Los mensajes se borran a los ${CORTE_DE_MENSAJES_EN_DIAS} dias`);

  const quien = (userId: string, sucursalId = sucursal.id): Quien => ({
    organizationId: sucursal.organizationId,
    sucursalId,
    userId,
  });

  await enTransaccion("Una directa: la ven los dos y nadie mas", async (tx) => {
    const yo = await usuarioDePrueba(tx, sucursal.organizationId, sucursal.id, "yo");
    const tu = await usuarioDePrueba(tx, sucursal.organizationId, sucursal.id, "tu");
    const tercero = await usuarioDePrueba(tx, sucursal.organizationId, sucursal.id, "tercero");

    const abierta = await abrirDirecta(tx, quien(yo), tu);
    ok(abierta.id !== undefined, "se abrio la conversacion");
    if (!abierta.id) return;
    creados.conversaciones.push(abierta.id);

    // Abrirla otra vez da LA MISMA, no una nueva. Sin esto, cada clic haria un hilo aparte.
    const deNuevo = await abrirDirecta(tx, quien(yo), tu);
    ok(deNuevo.id === abierta.id, "abrirla otra vez da la misma, no una nueva");
    const delOtroLado = await abrirDirecta(tx, quien(tu), yo);
    ok(delOtroLado.id === abierta.id, "y desde el otro lado tambien es la misma");

    const m = await mandarMensaje(tx, quien(yo), {
      conversacionId: abierta.id,
      texto: "Ya llego el proveedor",
    });
    ok(m.id !== undefined, "se mando el mensaje");
    if (m.id) creados.mensajes.push(m.id);

    const mia = await leerConversacion(quien(yo), abierta.id, tx);
    const tuya = await leerConversacion(quien(tu), abierta.id, tx);
    ok(mia.mensajes?.length === 1, "lo veo yo");
    ok(tuya.mensajes?.length === 1, "y lo ves tu");
    ok(mia.mensajes?.[0].mio === true && tuya.mensajes?.[0].mio === false, "y se sabe de quien es");

    // El tercero es de la misma sucursal y aun asi no entra: una directa es de dos.
    const ajena = await leerConversacion(quien(tercero), abierta.id, tx);
    ok(ajena.error !== undefined, `un tercero de la misma sucursal no la ve: ${ajena.error}`);
    const colado = await mandarMensaje(tx, quien(tercero), {
      conversacionId: abierta.id,
      texto: "Yo tambien opino",
    });
    ok(colado.error !== undefined, "ni puede escribir en ella");
    const bandejaAjena = await cargarBandeja(quien(tercero), tx);
    ok(
      !bandejaAjena.conversaciones.some((c) => c.id === abierta.id),
      "ni le aparece en su lista",
    );
  });

  await enTransaccion("No se cruza entre sucursales", async (tx) => {
    const cliente = tx as unknown as typeof prisma;
    const yo = await usuarioDePrueba(tx, sucursal.organizationId, sucursal.id, "aqui");
    const deAlLado = await cliente.user.create({
      data: {
        email: `prueba-chat-alado-${Date.now()}@ejemplo.invalido`,
        hashedPassword: "no-sirve-para-entrar",
        name: "Chat de al lado",
        role: "STAFF",
        organizationId: sucursal.organizationId,
        organizaciones: { create: { organizationId: sucursal.organizationId } },
        sucursales: { create: { sucursalId: otra.id } },
      },
      select: { id: true },
    });
    creados.usuarios.push(deAlLado.id);

    const intento = await abrirDirecta(tx, quien(yo), deAlLado.id);
    ok(intento.error !== undefined, `no se le escribe a otra sucursal: ${intento.error}`);
    const conmigo = await abrirDirecta(tx, quien(yo), yo);
    ok(conmigo.error !== undefined, "ni conmigo mismo");

    // El grupo de ESTA sucursal no lo alcanza quien esta en la de al lado.
    const grupo = await asegurarGrupo(tx, quien(yo));
    creados.conversaciones.push(grupo);
    await mandarMensaje(tx, quien(yo), { conversacionId: grupo, texto: "Buenos dias equipo" });

    const desdeAlLado = await leerConversacion(
      quien(deAlLado.id, otra.id),
      grupo,
      tx,
    );
    ok(desdeAlLado.error !== undefined, "y el grupo de aqui no se lee desde la de al lado");
  });

  await enTransaccion("El grupo: quien pertenece se calcula, no se guarda", async (tx) => {
    const cliente = tx as unknown as typeof prisma;
    const yo = await usuarioDePrueba(tx, sucursal.organizationId, sucursal.id, "fundador");
    const grupo = await asegurarGrupo(tx, quien(yo));
    creados.conversaciones.push(grupo);
    ok((await asegurarGrupo(tx, quien(yo))) === grupo, "el grupo es uno solo por sucursal");

    await mandarMensaje(tx, quien(yo), { conversacionId: grupo, texto: "Primer mensaje" });

    // Alguien que entra DESPUES lo lee sin que nadie lo tenga que agregar.
    const nuevo = await usuarioDePrueba(tx, sucursal.organizationId, sucursal.id, "recienllegado");
    const loSuyo = await leerConversacion(quien(nuevo), grupo, tx);
    ok(loSuyo.error === undefined, "quien entra despues lo lee sin que nadie lo agregue");
    ok(loSuyo.mensajes?.length === 1, "y ve lo que ya se habia dicho");

    // Y quien sale de la sucursal deja de alcanzarlo.
    await cliente.userSucursal.deleteMany({ where: { userId: nuevo, sucursalId: sucursal.id } });
    const yaNo = await leerConversacion(quien(nuevo), grupo, tx);
    ok(yaNo.error !== undefined, "y quien sale de la sucursal deja de leerlo");
  });

  await enTransaccion("El numerito: lo mio no cuenta y abrir lo baja", async (tx) => {
    const yo = await usuarioDePrueba(tx, sucursal.organizationId, sucursal.id, "cuenta");
    const tu = await usuarioDePrueba(tx, sucursal.organizationId, sucursal.id, "manda");
    const abierta = await abrirDirecta(tx, quien(yo), tu);
    if (!abierta.id) {
      ok(false, "no se pudo abrir");
      return;
    }
    creados.conversaciones.push(abierta.id);

    await mandarMensaje(tx, quien(yo), { conversacionId: abierta.id, texto: "Hola" });
    let mia = await cargarBandeja(quien(yo), tx);
    ok(mia.sinLeer === 0, "lo que yo mando no me cuenta como sin leer");

    const suya = await cargarBandeja(quien(tu), tx);
    ok(suya.sinLeer === 1, `al otro si le cuenta (dio ${suya.sinLeer})`);

    await mandarMensaje(tx, quien(tu), { conversacionId: abierta.id, texto: "Que paso" });
    await mandarMensaje(tx, quien(tu), { conversacionId: abierta.id, texto: "Ahi voy" });
    mia = await cargarBandeja(quien(yo), tx);
    ok(mia.sinLeer === 2, `dos mensajes suyos, dos sin leer (dio ${mia.sinLeer})`);

    await marcarLeido(tx, quien(yo), abierta.id);
    mia = await cargarBandeja(quien(yo), tx);
    ok(mia.sinLeer === 0, "abrir la conversacion baja el numerito");

    // Marcar leido no se mueve para atras: dos pestanas no pueden "des-leer".
    await marcarLeido(tx, quien(yo), abierta.id, new Date(Date.now() - 60 * 60 * 1000));
    mia = await cargarBandeja(quien(yo), tx);
    ok(mia.sinLeer === 0, "y una pestana vieja no puede des-leerlo");
  });

  await enTransaccion("Borrar deja la lapida, y solo el propio", async (tx) => {
    const cliente = tx as unknown as typeof prisma;
    const yo = await usuarioDePrueba(tx, sucursal.organizationId, sucursal.id, "arrepentido");
    const tu = await usuarioDePrueba(tx, sucursal.organizationId, sucursal.id, "testigo");
    const abierta = await abrirDirecta(tx, quien(yo), tu);
    if (!abierta.id) {
      ok(false, "no se pudo abrir");
      return;
    }
    creados.conversaciones.push(abierta.id);

    const m = await mandarMensaje(tx, quien(yo), {
      conversacionId: abierta.id,
      texto: "Esto no debi decirlo",
    });
    if (!m.id) {
      ok(false, "no se mando");
      return;
    }

    const ajeno = await borrarMensaje(tx, quien(tu), m.id);
    ok(ajeno.error !== undefined, `nadie borra el mensaje de otro: ${ajeno.error}`);

    const propio = await borrarMensaje(tx, quien(yo), m.id);
    ok(propio.error === undefined, "pero el propio si");

    const guardado = await cliente.mensaje.findUnique({
      where: { id: m.id },
      select: { texto: true, deletedAt: true },
    });
    ok(guardado?.texto === "", "el texto se vacia de verdad en la base");
    ok(guardado?.deletedAt !== null, "y queda marcado como borrado");

    const suya = await leerConversacion(quien(tu), abierta.id, tx);
    ok(suya.mensajes?.length === 1, "el renglon sigue ahi, como lapida");
    ok(suya.mensajes?.[0].borrado === true, "y el otro ve que algo se borro");
    ok(suya.mensajes?.[0].texto === "", "sin que el texto viaje a su navegador");

    const otraVez = await borrarMensaje(tx, quien(yo), m.id);
    ok(otraVez.error !== undefined, "borrarlo dos veces no hace nada");
  });

  await enTransaccion("Lo viejo no se lee y se barre", async (tx) => {
    const cliente = tx as unknown as typeof prisma;
    const yo = await usuarioDePrueba(tx, sucursal.organizationId, sucursal.id, "viejo");
    const tu = await usuarioDePrueba(tx, sucursal.organizationId, sucursal.id, "nuevo");
    const abierta = await abrirDirecta(tx, quien(yo), tu);
    if (!abierta.id) {
      ok(false, "no se pudo abrir");
      return;
    }
    creados.conversaciones.push(abierta.id);

    const haceMucho = new Date(Date.now() - (CORTE_DE_MENSAJES_EN_DIAS + 5) * 24 * 60 * 60 * 1000);
    const antiguo = await cliente.mensaje.create({
      data: { conversacionId: abierta.id, userId: yo, texto: "De hace meses", createdAt: haceMucho },
      select: { id: true },
    });
    creados.mensajes.push(antiguo.id);
    await mandarMensaje(tx, quien(yo), { conversacionId: abierta.id, texto: "De hoy" });

    const leida = await leerConversacion(quien(tu), abierta.id, tx);
    ok(leida.mensajes?.length === 1, "lo vencido no se muestra aunque siga en la base");
    ok(leida.mensajes?.[0].texto === "De hoy", "solo queda lo de hoy");

    // Mandar ya barrio: el de hace meses se fue cuando se mando el de hoy.
    const quedan = await cliente.mensaje.count({ where: { id: antiguo.id } });
    ok(quedan === 0, "y mandar un mensaje ya barrio lo vencido de verdad");

    const barridos = await barrerVencidos(tx, abierta.id);
    ok(barridos === 0, "barrer otra vez no encuentra nada");
  });

  await enTransaccion("Un mensaje vacio o larguisimo se rechaza", async (tx) => {
    const yo = await usuarioDePrueba(tx, sucursal.organizationId, sucursal.id, "limites");
    const grupo = await asegurarGrupo(tx, quien(yo));
    creados.conversaciones.push(grupo);

    const vacio = await mandarMensaje(tx, quien(yo), { conversacionId: grupo, texto: "   " });
    ok(vacio.error !== undefined, `vacio no: ${vacio.error}`);
    const larguisimo = await mandarMensaje(tx, quien(yo), {
      conversacionId: grupo,
      texto: "a".repeat(2500),
    });
    ok(larguisimo.error !== undefined, `dos mil quinientos caracteres tampoco: ${larguisimo.error}`);
    const inventado = await mandarMensaje(tx, quien(yo), {
      conversacionId: "conversacion-que-no-existe",
      texto: "Hola",
    });
    ok(inventado.error !== undefined, "ni a una conversacion inventada");
  });

  console.log("\nNada quedo escrito");
  const conversaciones = await prisma.conversacion.count({
    where: { id: { in: creados.conversaciones } },
  });
  ok(
    conversaciones === 0,
    `conversaciones que sobrevivieron: ${conversaciones} de ${creados.conversaciones.length}`,
  );
  const usuarios = await prisma.user.count({ where: { id: { in: creados.usuarios } } });
  ok(usuarios === 0, `usuarios que sobrevivieron: ${usuarios} de ${creados.usuarios.length}`);
  const mensajes = await prisma.mensaje.count({
    where: {
      OR: [
        { id: { in: creados.mensajes } },
        { conversacionId: { in: creados.conversaciones } },
        { userId: { in: creados.usuarios } },
      ],
    },
  });
  ok(mensajes === 0, `mensajes que sobrevivieron: ${mensajes}`);
  const participantes = await prisma.conversacionParticipante.count({
    where: {
      OR: [
        { conversacionId: { in: creados.conversaciones } },
        { userId: { in: creados.usuarios } },
      ],
    },
  });
  ok(participantes === 0, `participantes que sobrevivieron: ${participantes}`);
  ok(creados.conversaciones.length > 0, "la prueba si creo cosas (si no, no probo nada)");

  // Y que el numerito del menu no truene con alguien de verdad.
  const alguien = await prisma.user.findFirst({
    where: { isActive: true, sucursales: { some: { sucursalId: sucursal.id } } },
    select: { id: true, name: true, email: true },
  });
  if (alguien) {
    const n = await mensajesSinLeer(quien(alguien.id));
    ok(n >= 0, `el numerito corre contra un usuario de verdad: ${n} sin leer`);
  }

  console.log(`\n${fallas === 0 ? "todo bien" : `${fallas} fallas`}`);
  if (fallas > 0) process.exitCode = 1;
}

main().finally(() => prisma.$disconnect());
