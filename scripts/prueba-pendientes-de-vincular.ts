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
      lista.length === archivosAntes.length + 1,
      `la lista deberia traer un archivo mas que al empezar: ${archivosAntes.length} -> ${lista.length}`,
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

    // El numerito del boton suma nombres distintos de TODA la sucursal.
    afirmar(
      ahora === antes + 2,
      `el contador del boton dio ${ahora} y deberia ser ${antes + 2}`,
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
