/**
 * El tablero de avisos: que publique quien debe, que lo vea quien debe, y que el visto y el
 * enterado digan la verdad.
 *
 * ESCRIBE Y SE DESHACE. Cada escenario vive dentro de una transaccion que al final se revienta
 * a proposito, asi que corre contra produccion sin dejar nada. Al terminar se vuelve a
 * preguntar por los ids creados --POR ID, nunca por nombre: en SQL el guion bajo es un
 * comodin-- para comprobar que de verdad no quedo ninguno.
 *
 * Cada escenario abre su propia transaccion: en Postgres un comando que falla aborta la
 * transaccion entera, asi que compartir una haria que la primera caida tumbara a las demas.
 *
 * OJO: necesita la migracion 20261223020000_tablero_de_avisos aplicada. Sin ella no existen
 * las tablas ni el permiso PUBLISH_ANNOUNCEMENTS.
 *
 *   npx --no-install tsx --env-file=.env scripts/prueba-avisos.ts
 */
import { prisma } from "../lib/prisma";
import { cargarTablero, destinatariosDeLaSucursal } from "../lib/avisos/tablero";
import {
  corregirAviso,
  darsePorEnterado,
  marcarVistos,
  publicarAviso,
  regresarAvisoAlTablero,
  retirarAviso,
  type Quien,
} from "../lib/avisos/publicar";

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

/** Todo lo que se creo, para comprobar al final que no sobrevivio nada. */
const creados = { avisos: [] as string[], usuarios: [] as string[] };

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

/** Una persona de mentiras para hacerla leer el aviso. Se va con el rollback. */
async function usuarioDePrueba(
  tx: never,
  organizationId: string,
  sucursalId: string,
  etiqueta: string,
) {
  const cliente = tx as unknown as typeof prisma;
  const user = await cliente.user.create({
    data: {
      email: `prueba-avisos-${etiqueta}-${Date.now()}@ejemplo.invalido`,
      hashedPassword: "no-sirve-para-entrar",
      name: `Prueba ${etiqueta}`,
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
  if (!otra) throw new Error("Hace falta una segunda sucursal del mismo negocio para probar el aislamiento.");

  console.log(`Sucursal: ${sucursal.name}   La de al lado: ${otra.name}`);

  const base = (userId: string, sucursalId = sucursal.id): Quien => ({
    organizationId: sucursal.organizationId,
    sucursalId,
    userId,
    role: "STAFF",
    permissions: ["PUBLISH_ANNOUNCEMENTS"],
  });
  const sinPermiso = (userId: string): Quien => ({ ...base(userId), permissions: [] });

  await enTransaccion("Sin el permiso no se publica", async (tx) => {
    const autor = await usuarioDePrueba(tx, sucursal.organizationId, sucursal.id, "sin");
    const r = await publicarAviso(tx, sinPermiso(autor), {
      titulo: "No deberia existir",
      cuerpo: "Si esto se publica, el permiso no sirve.",
    });
    ok(r.error !== undefined, `se rechazo: ${r.error}`);
    const cuantos = await (tx as unknown as typeof prisma).announcement.count({
      where: { sucursalId: sucursal.id, title: "No deberia existir" },
    });
    ok(cuantos === 0, "y no quedo nada escrito");
  });

  await enTransaccion("Un aviso vacio o sin titulo se rechaza", async (tx) => {
    const autor = await usuarioDePrueba(tx, sucursal.organizationId, sucursal.id, "vacio");
    const corto = await publicarAviso(tx, base(autor), { titulo: "ab", cuerpo: "algo" });
    ok(corto.error !== undefined, `titulo de dos letras: ${corto.error}`);
    const vacio = await publicarAviso(tx, base(autor), { titulo: "Un titulo bueno", cuerpo: "   " });
    ok(vacio.error !== undefined, `cuerpo en blanco: ${vacio.error}`);
  });

  await enTransaccion("Quien publica cuenta como visto y enterado desde el minuto uno", async (tx) => {
    const autor = await usuarioDePrueba(tx, sucursal.organizationId, sucursal.id, "autor");
    const r = await publicarAviso(tx, base(autor), {
      titulo: "Manana llega el pedido a las 7",
      cuerpo: "Hay que estar desde las 6:45 para recibirlo.",
    });
    ok(r.id !== undefined, "se publico");
    if (!r.id) return;
    creados.avisos.push(r.id);

    const tablero = await cargarTablero(
      sucursal.organizationId,
      sucursal.id,
      autor,
      { conNombres: true },
      tx as never,
    );
    const aviso = tablero.avisos.find((a) => a.id === r.id);
    ok(aviso !== undefined, "aparece en el tablero de su sucursal");
    ok(aviso?.vistos === 1 && aviso?.enterados === 1, "cuenta 1 visto y 1 enterado: el suyo");
    ok(aviso?.meDiPorEnterado === true, "y a el no se le vuelve a preguntar");
  });

  await enTransaccion("Un aviso NO se asoma en la sucursal de al lado", async (tx) => {
    const autor = await usuarioDePrueba(tx, sucursal.organizationId, sucursal.id, "aislado");
    const r = await publicarAviso(tx, base(autor), {
      titulo: "Solo para esta sucursal",
      cuerpo: "Si esto aparece en la otra, el aislamiento no sirve.",
    });
    if (!r.id) {
      ok(false, "no se pudo publicar");
      return;
    }
    creados.avisos.push(r.id);

    const alLado = await cargarTablero(
      sucursal.organizationId,
      otra.id,
      autor,
      { conNombres: true },
      tx as never,
    );
    ok(
      !alLado.avisos.some((a) => a.id === r.id),
      `no aparece en ${otra.name}, que es el punto de todo esto`,
    );

    // Y tampoco se puede tocar desde alla, ni sabiendo el id.
    const desdeAlLado = await corregirAviso(tx, base(autor, otra.id), {
      id: r.id,
      titulo: "Secuestrado",
      cuerpo: "No deberia poder.",
    });
    ok(desdeAlLado.error !== undefined, `ni se puede editar desde la otra: ${desdeAlLado.error}`);

    const marcado = await marcarVistos(tx, base(autor, otra.id), [r.id]);
    ok(marcado.marcados === 0, "ni darle visto desde la otra sucursal");
  });

  await enTransaccion("El visto se escribe solo; el enterado lo aprieta la persona", async (tx) => {
    const cliente = tx as unknown as typeof prisma;
    const autor = await usuarioDePrueba(tx, sucursal.organizationId, sucursal.id, "jefe");
    const lector = await usuarioDePrueba(tx, sucursal.organizationId, sucursal.id, "lector");
    const r = await publicarAviso(tx, base(autor), {
      titulo: "Junta el viernes",
      cuerpo: "A las 10 en la oficina.",
    });
    if (!r.id) {
      ok(false, "no se pudo publicar");
      return;
    }
    creados.avisos.push(r.id);

    const primero = await marcarVistos(tx, base(lector), [r.id]);
    ok(primero.marcados === 1, "el lector lo vio");

    let tablero = await cargarTablero(sucursal.organizationId, sucursal.id, lector, { conNombres: true }, tx as never);
    let aviso = tablero.avisos.find((a) => a.id === r.id);
    ok(aviso?.vistos === 2, "van 2 vistos");
    ok(aviso?.enterados === 1, "pero sigue 1 enterado: verlo no es enterarse");
    ok(aviso?.loVi === true && aviso?.meDiPorEnterado === false, "al lector se le sigue ofreciendo el boton");
    ok(
      (aviso?.faltan ?? []).length > 0,
      "y aparece en la lista de los que faltan por darse por enterados",
    );

    const visto = await cliente.announcementRead.findUnique({
      where: { announcementId_userId: { announcementId: r.id, userId: lector } },
      select: { readAt: true },
    });
    const segundo = await marcarVistos(tx, base(lector), [r.id]);
    ok(segundo.marcados === 0, "volver a abrir el tablero no escribe otra vez");
    const vistoDespues = await cliente.announcementRead.findUnique({
      where: { announcementId_userId: { announcementId: r.id, userId: lector } },
      select: { readAt: true },
    });
    ok(
      visto?.readAt.getTime() === vistoDespues?.readAt.getTime(),
      "y no mueve la hora del visto: la que vale es la primera",
    );

    await darsePorEnterado(tx, base(lector), r.id);
    tablero = await cargarTablero(sucursal.organizationId, sucursal.id, lector, { conNombres: true }, tx as never);
    aviso = tablero.avisos.find((a) => a.id === r.id);
    ok(aviso?.enterados === 2, "ahora si van 2 enterados");
    ok(aviso?.meDiPorEnterado === true, "y al lector ya no se le pregunta");

    const antes = await cliente.announcementRead.findUnique({
      where: { announcementId_userId: { announcementId: r.id, userId: lector } },
      select: { acknowledgedAt: true },
    });
    await darsePorEnterado(tx, base(lector), r.id);
    const despues = await cliente.announcementRead.findUnique({
      where: { announcementId_userId: { announcementId: r.id, userId: lector } },
      select: { acknowledgedAt: true },
    });
    ok(
      antes?.acknowledgedAt?.getTime() === despues?.acknowledgedAt?.getTime(),
      "darle dos veces no mueve la fecha del enterado",
    );
  });

  await enTransaccion("Corregir no borra los vistos, y retirar tampoco", async (tx) => {
    const autor = await usuarioDePrueba(tx, sucursal.organizationId, sucursal.id, "editor");
    const lector = await usuarioDePrueba(tx, sucursal.organizationId, sucursal.id, "leyo");
    const r = await publicarAviso(tx, base(autor), { titulo: "Con una falta", cuerpo: "Ortografia." });
    if (!r.id) {
      ok(false, "no se pudo publicar");
      return;
    }
    creados.avisos.push(r.id);
    await marcarVistos(tx, base(lector), [r.id]);
    await darsePorEnterado(tx, base(lector), r.id);

    await corregirAviso(tx, base(autor), {
      id: r.id,
      titulo: "Sin la falta",
      cuerpo: "Ortografia corregida.",
    });
    let tablero = await cargarTablero(sucursal.organizationId, sucursal.id, autor, { conNombres: true }, tx as never);
    const aviso = tablero.avisos.find((a) => a.id === r.id);
    ok(aviso?.titulo === "Sin la falta", "el texto cambio");
    ok(
      aviso?.enterados === 2,
      "y los enterados siguen ahi: arreglar una coma no puede dejar a toda la sucursal como que no se entero",
    );

    await retirarAviso(tx, base(autor), r.id);
    tablero = await cargarTablero(sucursal.organizationId, sucursal.id, autor, { conNombres: true }, tx as never);
    ok(!tablero.avisos.some((a) => a.id === r.id), "retirado ya no sale en el tablero");
    ok(tablero.archivados >= 1, "pero se cuenta entre los retirados");

    const retirados = await cargarTablero(
      sucursal.organizationId,
      sucursal.id,
      autor,
      { conNombres: true, archivados: true },
      tx as never,
    );
    const guardado = retirados.avisos.find((a) => a.id === r.id);
    ok(guardado?.enterados === 2, "y conserva quien se habia dado por enterado");

    await regresarAvisoAlTablero(tx, base(autor), r.id);
    tablero = await cargarTablero(sucursal.organizationId, sucursal.id, autor, { conNombres: true }, tx as never);
    ok(tablero.avisos.some((a) => a.id === r.id), "y se puede regresar al tablero");
  });

  await enTransaccion("Sin permiso no se retira ni se corrige lo de otro", async (tx) => {
    const autor = await usuarioDePrueba(tx, sucursal.organizationId, sucursal.id, "duenio");
    const curioso = await usuarioDePrueba(tx, sucursal.organizationId, sucursal.id, "curioso");
    const r = await publicarAviso(tx, base(autor), { titulo: "Aviso formal", cuerpo: "Texto." });
    if (!r.id) {
      ok(false, "no se pudo publicar");
      return;
    }
    creados.avisos.push(r.id);

    const edito = await corregirAviso(tx, sinPermiso(curioso), {
      id: r.id,
      titulo: "Editado por quien no debe",
      cuerpo: "No.",
    });
    ok(edito.error !== undefined, `no puede editarlo: ${edito.error}`);
    const retiro = await retirarAviso(tx, sinPermiso(curioso), r.id);
    ok(retiro.error !== undefined, `ni retirarlo: ${retiro.error}`);
    // Pero si puede darse por enterado: leer el tablero no necesita permiso.
    const enterado = await darsePorEnterado(tx, sinPermiso(curioso), r.id);
    ok(enterado.error === undefined, "y si puede darse por enterado, que no necesita permiso");
  });

  await enTransaccion("El denominador del visto es quien de verdad puede abrirlo", async (tx) => {
    const antes = await destinatariosDeLaSucursal(sucursal.organizationId, sucursal.id, tx as never);
    const nuevo = await usuarioDePrueba(tx, sucursal.organizationId, sucursal.id, "nuevo");
    const despues = await destinatariosDeLaSucursal(sucursal.organizationId, sucursal.id, tx as never);
    ok(
      despues.length === antes.length + 1,
      `dar de alta a alguien en la sucursal sube el total (${antes.length} -> ${despues.length})`,
    );
    ok(despues.some((d) => d.id === nuevo), "y es esa persona");

    const ajeno = await (tx as unknown as typeof prisma).user.create({
      data: {
        email: `prueba-avisos-ajeno-${Date.now()}@ejemplo.invalido`,
        hashedPassword: "no-sirve-para-entrar",
        name: "Prueba ajeno",
        role: "STAFF",
        organizationId: sucursal.organizationId,
        organizaciones: { create: { organizationId: sucursal.organizationId } },
        sucursales: { create: { sucursalId: otra.id } },
      },
      select: { id: true },
    });
    creados.usuarios.push(ajeno.id);
    const conElAjeno = await destinatariosDeLaSucursal(sucursal.organizationId, sucursal.id, tx as never);
    ok(
      conElAjeno.length === despues.length,
      "alguien de la sucursal de al lado NO cuenta en este tablero",
    );
  });

  console.log("\nNada quedo escrito");
  const avisos = await prisma.announcement.count({ where: { id: { in: creados.avisos } } });
  ok(avisos === 0, `avisos que sobrevivieron: ${avisos} de ${creados.avisos.length}`);
  const usuarios = await prisma.user.count({ where: { id: { in: creados.usuarios } } });
  ok(usuarios === 0, `usuarios que sobrevivieron: ${usuarios} de ${creados.usuarios.length}`);
  const lecturas = await prisma.announcementRead.count({
    where: { OR: [{ announcementId: { in: creados.avisos } }, { userId: { in: creados.usuarios } }] },
  });
  ok(lecturas === 0, `lecturas que sobrevivieron: ${lecturas}`);
  ok(creados.avisos.length > 0, "la prueba si creo cosas (si no, no probo nada)");

  console.log(`\n${fallas === 0 ? "todo bien" : `${fallas} fallas`}`);
  if (fallas > 0) process.exitCode = 1;
}

main().finally(() => prisma.$disconnect());
