/**
 * La libreta de pendientes: que sea privada, que cada quien lleve su palomita, y que
 * compartir y mandar no sean lo mismo.
 *
 * ESCRIBE Y SE DESHACE. Cada escenario vive dentro de una transaccion que al final se
 * revienta a proposito, asi que corre contra produccion sin dejar nada. Al terminar se
 * pregunta por los ids creados --POR ID, nunca por nombre: en SQL el guion bajo es comodin--
 * para comprobar que no quedo ninguno.
 *
 * Cada escenario abre su propia transaccion: en Postgres un comando que falla aborta la
 * transaccion entera, asi que compartir una haria que la primera caida tumbara a las demas.
 *
 * OJO: necesita la migracion 20261223030000_pendientes_personales aplicada.
 *
 *   npx --no-install tsx --env-file=.env scripts/prueba-pendientes.ts
 */
import { prisma } from "../lib/prisma";
import { cargarLibreta } from "../lib/pendientes/lista";
import {
  anotarPendiente,
  borrarComentario,
  comentarPendiente,
  compartirPendiente,
  corregirPendiente,
  mandarPendiente,
  palomearPendiente,
  ponerCaptura,
  quitarPendiente,
  type Quien,
} from "../lib/pendientes/acciones";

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

const creados = { pendientes: [] as string[], usuarios: [] as string[] };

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

async function usuarioDePrueba(tx: never, organizationId: string, sucursalId: string, etiqueta: string) {
  const cliente = tx as unknown as typeof prisma;
  const user = await cliente.user.create({
    data: {
      email: `prueba-pendientes-${etiqueta}-${Date.now()}@ejemplo.invalido`,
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
  if (!otra) throw new Error("Hace falta una segunda sucursal del mismo negocio.");

  console.log(`Sucursal: ${sucursal.name}   La de al lado: ${otra.name}`);

  const quien = (userId: string, sucursalId = sucursal.id): Quien => ({
    organizationId: sucursal.organizationId,
    sucursalId,
    userId,
  });
  const libreta = (userId: string, tx: never) =>
    cargarLibreta(sucursal.organizationId, sucursal.id, userId, tx as never);

  await enTransaccion("Lo que anoto es mio y de nadie mas", async (tx) => {
    const yo = await usuarioDePrueba(tx, sucursal.organizationId, sucursal.id, "yo");
    const otroCualquiera = await usuarioDePrueba(tx, sucursal.organizationId, sucursal.id, "otro");
    const r = await anotarPendiente(tx, quien(yo), { texto: "Pedir la factura de la compra 43" });
    ok(r.id !== undefined, "se anoto");
    if (!r.id) return;
    creados.pendientes.push(r.id);

    const mia = await libreta(yo, tx);
    ok(mia.pendientes.length === 1, "aparece en mi libreta");
    ok(mia.total === 1 && mia.hechos === 0 && mia.porcentaje === 0, "y el avance arranca en 0%");

    const ajena = await libreta(otroCualquiera, tx);
    ok(
      ajena.pendientes.length === 0,
      "y NO aparece en la de nadie mas, que es todo el punto de la libreta",
    );

    // Ni sabiendo el id: las acciones filtran por participacion, no por sucursal.
    const intento = await corregirPendiente(tx, quien(otroCualquiera), {
      id: r.id,
      texto: "Secuestrado",
    });
    ok(intento.error !== undefined, `ni conociendo el id se puede tocar: ${intento.error}`);
    const borrado = await quitarPendiente(tx, quien(otroCualquiera), r.id);
    ok(borrado.error !== undefined, "ni borrar el de otro");
  });

  await enTransaccion("Un pendiente vacio se rechaza", async (tx) => {
    const yo = await usuarioDePrueba(tx, sucursal.organizationId, sucursal.id, "vacio");
    const r = await anotarPendiente(tx, quien(yo), { texto: "   " });
    ok(r.error !== undefined, `se rechazo: ${r.error}`);
  });

  await enTransaccion("El avance cuenta lo mio y se mueve al palomear", async (tx) => {
    const yo = await usuarioDePrueba(tx, sucursal.organizationId, sucursal.id, "avance");
    const ids: string[] = [];
    for (const texto of ["Uno", "Dos", "Tres", "Cuatro"]) {
      const r = await anotarPendiente(tx, quien(yo), { texto });
      if (r.id) {
        ids.push(r.id);
        creados.pendientes.push(r.id);
      }
    }
    await palomearPendiente(tx, quien(yo), { id: ids[0], hecho: true });
    let mia = await libreta(yo, tx);
    ok(mia.porcentaje === 25, `1 de 4 es 25% (dio ${mia.porcentaje}%)`);
    ok(mia.pendientes.find((p) => p.id === ids[0])?.hecho === true, "y ese queda palomeado");

    await palomearPendiente(tx, quien(yo), { id: ids[0], hecho: false });
    mia = await libreta(yo, tx);
    ok(mia.porcentaje === 0, "se puede despalomear y el avance regresa");
  });

  await enTransaccion("Compartido: les sale a los dos y cada quien lleva su palomita", async (tx) => {
    const yo = await usuarioDePrueba(tx, sucursal.organizationId, sucursal.id, "jefe");
    const companiero = await usuarioDePrueba(tx, sucursal.organizationId, sucursal.id, "companiero");
    const r = await anotarPendiente(tx, quien(yo), { texto: "Contar la camara fria" });
    if (!r.id) {
      ok(false, "no se pudo anotar");
      return;
    }
    creados.pendientes.push(r.id);

    await compartirPendiente(tx, quien(yo), { id: r.id, conUserId: companiero });
    const suya = await libreta(companiero, tx);
    ok(suya.pendientes.some((p) => p.id === r.id), "le aparecio al companiero");
    ok(
      suya.pendientes.find((p) => p.id === r.id)?.deParteDe !== null,
      "y le dice quien se lo paso",
    );

    // El companiero lo termina. A mi NO me lo termina.
    await palomearPendiente(tx, quien(companiero), { id: r.id, hecho: true });
    const mia = await libreta(yo, tx);
    const miRenglon = mia.pendientes.find((p) => p.id === r.id);
    ok(miRenglon?.hecho === false, "que el lo haga NO me lo palomea a mi");
    ok(
      miRenglon?.conQuien.some((c) => c.hecho) === true,
      "pero si veo que el ya lo hizo",
    );
    ok(mia.porcentaje === 0, "y mi avance sigue en 0: el avance es mio");

    // Compartirlo otra vez no le borra la palomita ni se lo duplica.
    await compartirPendiente(tx, quien(yo), { id: r.id, conUserId: companiero });
    const otraVez = await libreta(companiero, tx);
    ok(
      otraVez.pendientes.filter((p) => p.id === r.id).length === 1,
      "compartirlo dos veces no se lo pone dos veces",
    );
    ok(
      otraVez.pendientes.find((p) => p.id === r.id)?.hecho === true,
      "ni le borra la palomita que ya tenia",
    );
  });

  await enTransaccion("Mandado: pasa a su lista y se va de la mia", async (tx) => {
    const yo = await usuarioDePrueba(tx, sucursal.organizationId, sucursal.id, "manda");
    const destinatario = await usuarioDePrueba(tx, sucursal.organizationId, sucursal.id, "recibe");
    const r = await anotarPendiente(tx, quien(yo), { texto: "Hablarle al proveedor" });
    if (!r.id) {
      ok(false, "no se pudo anotar");
      return;
    }
    creados.pendientes.push(r.id);

    await mandarPendiente(tx, quien(yo), { id: r.id, aUserId: destinatario });
    const mia = await libreta(yo, tx);
    const suya = await libreta(destinatario, tx);
    ok(!mia.pendientes.some((p) => p.id === r.id), "se fue de mi lista");
    ok(suya.pendientes.some((p) => p.id === r.id), "y esta en la suya");
    ok(
      suya.pendientes.find((p) => p.id === r.id)?.deParteDe !== null,
      "diciendole quien se lo mando",
    );

    // Y el pendiente NO se borro al quedarme sin el: sigue vivo porque alguien lo tiene.
    const sigueVivo = await (tx as unknown as typeof prisma).pendiente.count({ where: { id: r.id } });
    ok(sigueVivo === 1, "el pendiente sigue existiendo, no se borro al soltarlo yo");
  });

  await enTransaccion("No se comparte con gente de otra sucursal", async (tx) => {
    const yo = await usuarioDePrueba(tx, sucursal.organizationId, sucursal.id, "aqui");
    const deAlLado = await (tx as unknown as typeof prisma).user.create({
      data: {
        email: `prueba-pendientes-alado-${Date.now()}@ejemplo.invalido`,
        hashedPassword: "no-sirve-para-entrar",
        name: "Prueba de al lado",
        role: "STAFF",
        organizationId: sucursal.organizationId,
        organizaciones: { create: { organizationId: sucursal.organizationId } },
        sucursales: { create: { sucursalId: otra.id } },
      },
      select: { id: true },
    });
    creados.usuarios.push(deAlLado.id);

    const r = await anotarPendiente(tx, quien(yo), { texto: "Algo mio" });
    if (!r.id) {
      ok(false, "no se pudo anotar");
      return;
    }
    creados.pendientes.push(r.id);

    const compartido = await compartirPendiente(tx, quien(yo), { id: r.id, conUserId: deAlLado.id });
    ok(compartido.error !== undefined, `no se comparte con otra sucursal: ${compartido.error}`);
    const mandado = await mandarPendiente(tx, quien(yo), { id: r.id, aUserId: deAlLado.id });
    ok(mandado.error !== undefined, "ni se le manda");

    const conmigoMismo = await compartirPendiente(tx, quien(yo), { id: r.id, conUserId: yo });
    ok(conmigoMismo.error !== undefined, "ni conmigo mismo, que no significa nada");
  });

  await enTransaccion("Borrar lo saca de MI lista, no de la del otro", async (tx) => {
    const cliente = tx as unknown as typeof prisma;
    const yo = await usuarioDePrueba(tx, sucursal.organizationId, sucursal.id, "borra");
    const companiero = await usuarioDePrueba(tx, sucursal.organizationId, sucursal.id, "sequeda");
    const r = await anotarPendiente(tx, quien(yo), { texto: "Entre los dos" });
    if (!r.id) {
      ok(false, "no se pudo anotar");
      return;
    }
    creados.pendientes.push(r.id);
    await compartirPendiente(tx, quien(yo), { id: r.id, conUserId: companiero });

    await quitarPendiente(tx, quien(yo), r.id);
    const mia = await libreta(yo, tx);
    const suya = await libreta(companiero, tx);
    ok(!mia.pendientes.some((p) => p.id === r.id), "se fue de la mia");
    ok(
      suya.pendientes.some((p) => p.id === r.id),
      "y SIGUE en la del companiero: limpiar mi libreta no le desaparece la tarea",
    );

    // Cuando ya no le queda nadie, ahi si se va del todo.
    await quitarPendiente(tx, quien(companiero), r.id);
    const quedan = await cliente.pendiente.count({ where: { id: r.id } });
    ok(quedan === 0, "y cuando no le queda nadie, se borra de verdad");
  });

  await enTransaccion("La captura se guarda, se cambia y se quita", async (tx) => {
    const cliente = tx as unknown as typeof prisma;
    const yo = await usuarioDePrueba(tx, sucursal.organizationId, sucursal.id, "captura");
    // Un PNG de 1x1 de verdad, para no inventar bytes que no son una imagen.
    const png = new Uint8Array(
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
        "base64",
      ),
    );
    const r = await anotarPendiente(tx, quien(yo), {
      texto: "Con captura",
      imagen: { bytes: png, mime: "image/png", nombre: "captura.png" },
    });
    if (!r.id) {
      ok(false, "no se pudo anotar");
      return;
    }
    creados.pendientes.push(r.id);

    const mia = await libreta(yo, tx);
    ok(mia.pendientes.find((p) => p.id === r.id)?.tieneImagen === true, "la libreta dice que trae captura");

    const guardada = await cliente.pendiente.findUnique({
      where: { id: r.id },
      select: { imagen: true, imagenMime: true },
    });
    ok(guardada?.imagen?.length === png.length, "y los bytes guardados son los que se mandaron");
    ok(guardada?.imagenMime === "image/png", "con su tipo");

    const malTipo = await ponerCaptura(tx, quien(yo), {
      id: r.id,
      imagen: { bytes: png, mime: "application/pdf", nombre: "no.pdf" },
    });
    ok(malTipo.error !== undefined, `un PDF no es una captura: ${malTipo.error}`);

    const grandota = new Uint8Array(3 * 1024 * 1024);
    const pesada = await ponerCaptura(tx, quien(yo), {
      id: r.id,
      imagen: { bytes: grandota, mime: "image/png", nombre: "enorme.png" },
    });
    ok(pesada.error !== undefined, `tres megas no pasan: ${pesada.error}`);

    await ponerCaptura(tx, quien(yo), { id: r.id, imagen: null });
    const sinElla = await libreta(yo, tx);
    ok(
      sinElla.pendientes.find((p) => p.id === r.id)?.tieneImagen === false,
      "y se puede quitar",
    );
  });

  await enTransaccion("Los comentarios los ven los dos, y cada quien borra los suyos", async (tx) => {
    const yo = await usuarioDePrueba(tx, sucursal.organizationId, sucursal.id, "habla");
    const companiero = await usuarioDePrueba(tx, sucursal.organizationId, sucursal.id, "contesta");
    const ajeno = await usuarioDePrueba(tx, sucursal.organizationId, sucursal.id, "miron");
    const r = await anotarPendiente(tx, quien(yo), { texto: "Cuadrar la camara fria" });
    if (!r.id) {
      ok(false, "no se pudo anotar");
      return;
    }
    creados.pendientes.push(r.id);
    await compartirPendiente(tx, quien(yo), { id: r.id, conUserId: companiero });

    const vacio = await comentarPendiente(tx, quien(yo), { id: r.id, texto: "   " });
    ok(vacio.error !== undefined, `un comentario vacio se rechaza: ${vacio.error}`);

    const mio = await comentarPendiente(tx, quien(yo), {
      id: r.id,
      texto: "Ya le hable al proveedor, falta que conteste",
    });
    ok(mio.id !== undefined, "se comento");
    await comentarPendiente(tx, quien(companiero), { id: r.id, texto: "Va, yo lo cuento manana" });

    const mia = await libreta(yo, tx);
    const suya = await libreta(companiero, tx);
    const aqui = mia.pendientes.find((p) => p.id === r.id);
    const alla = suya.pendientes.find((p) => p.id === r.id);
    ok(aqui?.comentarios.length === 2, "los dos comentarios se ven de mi lado");
    ok(alla?.comentarios.length === 2, "y los mismos dos del lado del companiero");
    ok(
      aqui?.comentarios[0].texto.startsWith("Ya le hable") === true,
      "en orden: primero el mas viejo",
    );
    ok(aqui?.comentarios[0].mio === true && aqui?.comentarios[1].mio === false, "y se sabe cual es de quien");
    ok(
      alla?.comentarios[0].mio === false && alla?.comentarios[1].mio === true,
      "visto al reves desde el otro lado",
    );

    // Quien no participa no ve el hilo, ni conociendo el id del pendiente.
    const deFuera = await libreta(ajeno, tx);
    ok(
      !deFuera.pendientes.some((p) => p.id === r.id),
      "quien no participa no ve el pendiente ni su hilo",
    );
    const intento = await comentarPendiente(tx, quien(ajeno), { id: r.id, texto: "Yo opino" });
    ok(intento.error !== undefined, `ni puede comentarlo: ${intento.error}`);

    // Cada quien borra los suyos.
    const ajenoBorra = await borrarComentario(tx, quien(companiero), mio.id!);
    ok(ajenoBorra.error !== undefined, `nadie borra el comentario de otro: ${ajenoBorra.error}`);
    const yoBorro = await borrarComentario(tx, quien(yo), mio.id!);
    ok(yoBorro.error === undefined, "pero el propio si");
    const despues = await libreta(yo, tx);
    ok(
      despues.pendientes.find((p) => p.id === r.id)?.comentarios.length === 1,
      "y queda solo el del companiero",
    );
  });

  console.log("\nNada quedo escrito");
  const pendientes = await prisma.pendiente.count({ where: { id: { in: creados.pendientes } } });
  ok(pendientes === 0, `pendientes que sobrevivieron: ${pendientes} de ${creados.pendientes.length}`);
  const usuarios = await prisma.user.count({ where: { id: { in: creados.usuarios } } });
  ok(usuarios === 0, `usuarios que sobrevivieron: ${usuarios} de ${creados.usuarios.length}`);
  const participaciones = await prisma.pendienteParticipante.count({
    where: { OR: [{ pendienteId: { in: creados.pendientes } }, { userId: { in: creados.usuarios } }] },
  });
  ok(participaciones === 0, `participaciones que sobrevivieron: ${participaciones}`);
  const comentarios = await prisma.pendienteComentario.count({
    where: { OR: [{ pendienteId: { in: creados.pendientes } }, { userId: { in: creados.usuarios } }] },
  });
  ok(comentarios === 0, `comentarios que sobrevivieron: ${comentarios}`);
  ok(creados.pendientes.length > 0, "la prueba si creo cosas (si no, no probo nada)");

  console.log(`\n${fallas === 0 ? "todo bien" : `${fallas} fallas`}`);
  if (fallas > 0) process.exitCode = 1;
}

main().finally(() => prisma.$disconnect());
