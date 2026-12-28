/**
 * Los pendientes de vincular: que la lista vea lo que esta esperando y lo cuente bien.
 *
 * ESCRIBE, pero no deja nada: todo corre dentro de una transaccion que se revienta a proposito
 * al final, y los ayudantes reciben el cliente de ESA transaccion, que es la unica forma de que
 * vean lo que acaban de escribir. Se corre a mano:
 *
 *   npx --no-install tsx --env-file=.env scripts/prueba-pendientes-de-vincular.ts
 *
 * Lo que se afirma, y por que:
 *
 *  1. Un archivo con renglones PENDING aparece en la lista. Es lo unico que la pantalla promete,
 *     y es justo lo que hoy no pasaba: los pendientes solo existian en la direccion del lote.
 *  2. Cuenta NOMBRES distintos, no renglones. Diez ventas de la misma coca son UNA decision; si
 *     dijera diez, el numerito del boton mentiria sobre cuanto trabajo falta.
 *  3. El dinero que reporta es cantidad x precio de lo pendiente, y NADA MAS de lo pendiente: lo
 *     que ya se reconocio no cuenta, porque ese si esta contado en las ventas.
 *  4. Un archivo sin un solo renglon pendiente NO sale en la lista. Una lista de pendientes que
 *     nunca se vacia no la lee nadie.
 *  5. `ventasCargadas` distingue el archivo que no debio subirse --cero ventas, se puede
 *     descartar-- del que ya cargo ventas y nada mas le faltan nombres. Es lo que decide si el
 *     boton de descartar se pinta, y pintarlo de mas seria ofrecer borrar ventas buenas.
 *  6. Un nombre pendiente en DOS archivos cuenta UNA vez en el total. Vincularlo alcanza a todos
 *     los renglones de ese nombre en la sucursal, asi que es una sola decision; sumando archivo
 *     por archivo diria dos, y el total de la pantalla dejaria de cuadrar con el del boton.
 */
import { prisma } from "../lib/prisma";
import {
  cargarPendientesDeVincular,
  contarNombresPendientes,
} from "../lib/ventas/pendientes";
import { normalize } from "../lib/normalize";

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

const casi = (a: number, b: number) => Math.abs(a - b) < 0.0001;

async function main() {
  const suc = await prisma.sucursal.findFirst({
    where: { isActive: true },
    select: { id: true, name: true, organizationId: true },
    orderBy: { name: "asc" },
  });
  if (!suc) throw new Error("No hay ninguna sucursal activa con la cual probar.");
  console.log(`Probando en ${suc.name}`);

  // De cuantos parte esta sucursal hoy: lo que se afirma es la DIFERENCIA, para que la prueba
  // no dependa de que la sucursal este limpia.
  const antes = await contarNombresPendientes(suc.id);
  const archivosAntes = await cargarPendientesDeVincular(suc.id);

  await sinDejarRastro(async (tx) => {
    const nuevo = async (fileName: string) =>
      tx.importBatch.create({
        data: {
          organizationId: suc.organizationId,
          sucursalId: suc.id,
          fileName,
          headers: [],
          rawRows: [],
          status: "PROCESSED",
        },
        select: { id: true },
      });

    const renglon = async (
      batchId: string,
      rawName: string,
      cantidad: number,
      precio: number,
      status: "PENDING" | "MATCHED",
    ) =>
      tx.importRow.create({
        data: {
          importBatchId: batchId,
          rawName,
          normalizedName: normalize(rawName),
          date: new Date("2026-12-27T00:00:00.000Z"),
          quantitySold: cantidad,
          unitPrice: precio,
          status,
        },
      });

    // Archivo A: dos nombres distintos pendientes, uno de ellos repetido tres veces, mas un
    // renglon ya reconocido que NO debe contarse en el dinero pendiente.
    const a = await nuevo("PRUEBA pendientes A.xlsx");
    await renglon(a.id, "COCA COLA PRUEBA", 2, 30, "PENDING");
    await renglon(a.id, "coca cola prueba", 1, 30, "PENDING");
    await renglon(a.id, "COCA  COLA  PRUEBA", 3, 30, "PENDING");
    await renglon(a.id, "ALITAS PRUEBA", 1, 150, "PENDING");
    await renglon(a.id, "ESTE YA SE RECONOCIO", 10, 999, "MATCHED");

    // Archivo B: todo reconocido. No debe aparecer en la lista.
    const b = await nuevo("PRUEBA pendientes B.xlsx");
    await renglon(b.id, "OTRA COSA PRUEBA", 5, 40, "MATCHED");

    // Archivo C: trae un nombre NUEVO y uno que ya estaba pendiente en el archivo A. Entre los
    // dos archivos hay 3 decisiones distintas que tomar, no 4.
    const c = await nuevo("PRUEBA pendientes C.xlsx");
    await renglon(c.id, "ALITAS PRUEBA", 2, 150, "PENDING");
    await renglon(c.id, "SOLO EN EL C PRUEBA", 1, 80, "PENDING");

    const lista = await cargarPendientesDeVincular(suc.id, tx);
    const ahora = await contarNombresPendientes(suc.id, tx);

    // --- 1. Aparece -------------------------------------------------------------------------
    const archivoA = lista.find((l) => l.batchId === a.id);
    afirmar(!!archivoA, "el archivo con renglones pendientes no salio en la lista");

    // --- 4. El que no tiene pendientes, no ----------------------------------------------------
    afirmar(
      !lista.some((l) => l.batchId === b.id),
      "un archivo sin un solo pendiente se colo a la lista de pendientes",
    );
    afirmar(
      lista.length === archivosAntes.length + 2,
      `la lista deberia traer dos archivos mas que al empezar: ${archivosAntes.length} -> ${lista.length}`,
    );

    if (archivoA) {
      // --- 2. Cuenta nombres, no renglones ----------------------------------------------------
      afirmar(
        archivoA.nombres === 2,
        `conto ${archivoA.nombres} nombres en vez de 2: tres ventas de la misma coca son UNA decision`,
      );
      afirmar(
        archivoA.renglones === 4,
        `conto ${archivoA.renglones} renglones pendientes en vez de 4`,
      );

      // --- 3. El dinero es solo el pendiente ---------------------------------------------------
      // 2x30 + 1x30 + 3x30 + 1x150 = 330. El renglon MATCHED de $9,990 no va.
      afirmar(
        casi(archivoA.importe, 330),
        `el importe pendiente dio ${archivoA.importe} en vez de 330: se colo lo ya reconocido`,
      );
      afirmar(casi(archivoA.piezas, 7), `conto ${archivoA.piezas} piezas en vez de 7`);

      // --- 5. Saber si se puede descartar ------------------------------------------------------
      afirmar(
        archivoA.ventasCargadas === 0,
        "dijo que el archivo ya tenia ventas cargadas cuando no habia ninguna",
      );
    }

    // --- 6. El repetido cuenta una sola vez --------------------------------------------------
    const archivoC = lista.find((l) => l.batchId === c.id);
    afirmar(!!archivoC, "el tercer archivo con pendientes no salio en la lista");
    afirmar(
      archivoC?.nombres === 2,
      `el archivo C deberia traer 2 nombres y trajo ${archivoC?.nombres}`,
    );

    // Nombres distintos nuevos: COCA COLA, ALITAS y SOLO EN EL C. Tres, no cuatro: ALITAS esta
    // pendiente en el A y en el C, y se resuelve de una sola vez.
    afirmar(
      ahora === antes + 3,
      `el contador del boton dio ${ahora} y deberia ser ${antes + 3}: ALITAS esta en dos archivos y es UNA decision`,
    );

    // Y que de verdad el repetido sea el que hace la diferencia: sumando archivo por archivo
    // saldria uno mas. Es justo el numero que la pantalla ya no usa.
    const sumaPorArchivo = lista.reduce((suma, a) => suma + a.nombres, 0);
    const sumaAntes = archivosAntes.reduce((suma, a) => suma + a.nombres, 0);
    afirmar(
      sumaPorArchivo === sumaAntes + 4,
      `sumando archivo por archivo deberian salir ${sumaAntes + 4} y salieron ${sumaPorArchivo}`,
    );
  });

  // Que de verdad no quedo nada.
  const despues = await contarNombresPendientes(suc.id);
  afirmar(
    despues === antes,
    `la prueba dejo rastro: habia ${antes} nombres pendientes y quedaron ${despues}`,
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

main().finally(() => prisma.$disconnect());
