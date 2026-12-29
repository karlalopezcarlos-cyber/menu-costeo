/**
 * Corregir una tablajeria: que cambie lo que debe, que el costo de los productos que salen la
 * siga, que quede anotado quien la movio, y que no se pueda tocar lo que no se debe.
 *
 * ESCRIBE Y SE DESHACE. Cada escenario vive dentro de una transaccion que al final se revienta
 * a proposito, asi que corre contra produccion sin dejar nada. Al terminar se vuelve a
 * preguntar por los ids que se crearon --por id, no por nombre, porque en SQL el guion bajo es
 * comodin y un LIKE '__prueba%' casa con cualquier cosa-- para comprobar que no quedo ninguno.
 *
 * Cada escenario abre su propia transaccion: en Postgres un comando que falla aborta la
 * transaccion entera, asi que compartir una haria que la primera caida tumbara a las demas.
 *
 * OJO: necesita la migracion 20261224060000_bitacora_de_tablajeria aplicada. Sin ella la base
 * no conoce la tabla portioning_activities, el INSERT falla y se cae todo lo que venga despues.
 *
 *   npx --no-install tsx --env-file=.env scripts/prueba-editar-transformacion.ts
 */
import Decimal from "decimal.js";
import { prisma } from "../lib/prisma";
import { editarTransformacion } from "../lib/portioning/editar";
import type { TransformationProduct } from "../lib/transformations";
import type { Prisma } from "../generated/prisma/client";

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
const creados = {
  productos: [] as string[],
  transformaciones: [] as string[],
  cierres: [] as string[],
  bitacora: [] as string[],
};

type Tx = Prisma.TransactionClient;

async function enTransaccion(nombre: string, cuerpo: (tx: Tx) => Promise<void>) {
  console.log(`\n${nombre}`);
  try {
    await prisma.$transaction(async (tx) => {
      await cuerpo(tx as Tx);
      throw new Error(REVENTAR);
    });
  } catch (error) {
    if (!(error instanceof Error) || error.message !== REVENTAR) throw error;
  }
}

/** La ficha que la correccion espera recibir, armada a mano porque el catalogo real no ve
 *  dentro de la transaccion. */
function ficha(
  p: { id: string; name: string },
  extra: Partial<TransformationProduct> = {},
): TransformationProduct {
  return {
    id: p.id,
    name: p.name,
    baseUnit: "KG",
    baseUnitLabel: "KG",
    isProcessed: false,
    isTransformable: true,
    categoryName: null,
    currentUnitCost: "0",
    grossUnitCost: "20",
    yieldPercentage: "100",
    portionQty: null,
    portionUnit: null,
    defaultSourceProductId: null,
    extraCostPerUnit: "0",
    extrasRecipeName: null,
    ...extra,
  };
}

async function main() {
  const sucursal = await prisma.sucursal.findFirst({
    where: { portioningEntries: { some: {} } },
    orderBy: { portioningEntries: { _count: "desc" } },
    select: { id: true, name: true, organizationId: true },
  });
  if (!sucursal) throw new Error("No hay una sucursal con transformaciones.");
  // Un alias no nulo: dentro de las funciones anidadas TS ya no recuerda el if de arriba.
  const tienda = sucursal;

  const otraSucursal = await prisma.sucursal.findFirst({
    where: { id: { not: tienda.id } },
    select: { id: true, name: true, organizationId: true },
  });

  const usuario = await prisma.user.findFirst({
    where: { organizationId: tienda.organizationId },
    select: { id: true },
  });

  console.log(`Sucursal de prueba: ${tienda.name}`);

  const quien = {
    userId: usuario?.id ?? null,
    organizationId: tienda.organizationId,
    sucursalId: tienda.id,
  };

  const HOY = new Date().toISOString().slice(0, 10);

  /** Crea el escenario: un producto que entra, dos que salen, y una transformacion guardada. */
  async function montar(
    tx: Tx,
    opciones: { fecha?: string; dosSalidas?: boolean; sucursalId?: string } = {},
  ) {
    const sucursalId = opciones.sucursalId ?? tienda.id;
    const fecha = new Date(`${opciones.fecha ?? HOY}T00:00:00.000Z`);

    const base = { organizationId: tienda.organizationId, baseUnit: "KG" as const };
    const origen = await tx.product.create({
      data: { ...base, name: "ZZ prueba origen", currentUnitCost: "20" },
      select: { id: true, name: true },
    });
    const salidaA = await tx.product.create({
      data: { ...base, name: "ZZ prueba salida A", isProcessed: true },
      select: { id: true, name: true },
    });
    const salidaB = await tx.product.create({
      data: { ...base, name: "ZZ prueba salida B", isProcessed: true },
      select: { id: true, name: true },
    });
    const otroOrigen = await tx.product.create({
      data: { ...base, name: "ZZ prueba otro origen", currentUnitCost: "50" },
      select: { id: true, name: true },
    });
    creados.productos.push(origen.id, salidaA.id, salidaB.id, otroOrigen.id);

    const salidas = opciones.dosSalidas
      ? [
          { productId: salidaA.id, qty: "6", refQtyPerUnit: "1", realUnitCost: "20" },
          { productId: salidaB.id, qty: "2", refQtyPerUnit: "1", realUnitCost: "20" },
        ]
      : [{ productId: salidaA.id, qty: "8", refQtyPerUnit: "1", realUnitCost: "25" }];

    const org = await tx.organization.update({
      where: { id: tienda.organizationId },
      data: { nextPortioningFolio: { increment: 1 } },
      select: { nextPortioningFolio: true },
    });

    const entry = await tx.portioningEntry.create({
      data: {
        organizationId: tienda.organizationId,
        sucursalId,
        folio: org.nextPortioningFolio - 1,
        type: "CLEANING",
        date: fecha,
        productId: origen.id,
        initialQty: "10",
        unitCost: "20",
        realYieldPct: "80.00",
        createdByUserId: usuario?.id ?? null,
        outputs: { create: salidas.map((s, i) => ({ ...s, sortOrder: i })) },
      },
      select: { id: true, folio: true },
    });
    creados.transformaciones.push(entry.id);

    const catalogo = [
      ficha(origen),
      ficha(salidaA, { isProcessed: true }),
      ficha(salidaB, { isProcessed: true }),
      ficha(otroOrigen, { grossUnitCost: "50" }),
    ];

    return { entry, origen, salidaA, salidaB, otroOrigen, catalogo };
  }

  // ----------------------------------------------------------------------------------------
  await enTransaccion("Corregir cuanto entro", async (tx) => {
    const { entry, origen, salidaA, catalogo } = await montar(tx);

    const r = await editarTransformacion(tx, quien, entry.id, catalogo, {
      dateRaw: HOY,
      sourceProductId: origen.id,
      initialQty: "20",
      comment: "se habia tecleado la mitad",
      filas: [{ productId: salidaA.id, qty: "8", ref: "1" }],
    });

    ok(!r.error, `no devuelve error (${r.error ?? "sin error"})`);

    const despues = await tx.portioningEntry.findUnique({
      where: { id: entry.id },
      include: { outputs: true },
    });
    ok(despues?.initialQty.toString() === "20", "lo que entro quedo en 20");
    ok(despues?.folio === entry.folio, "el folio no cambio");
    ok(despues?.comment === "se habia tecleado la mitad", "el comentario se guardo");
    ok(despues?.outputs.length === 1, "sigue habiendo una sola salida");

    // 20 KG a $20 = $400 entre 8 piezas de 1 KG = $50 cada una.
    const costo = new Decimal(despues?.outputs[0].realUnitCost.toString() ?? "0");
    ok(costo.equals(50), `el costo por unidad se recalculo a 50 (dio ${costo.toString()})`);

    const producto = await tx.product.findUnique({
      where: { id: salidaA.id },
      select: { currentUnitCost: true },
    });
    ok(
      new Decimal(producto?.currentUnitCost.toString() ?? "0").equals(50),
      "el producto que salio quedo costeado en 50",
    );

    // 8 de 20 = 40%.
    ok(despues?.realYieldPct.toString() === "40", "el rendimiento se recalculo a 40%");
  });

  // ----------------------------------------------------------------------------------------
  await enTransaccion("El costo de lo que entro se queda congelado", async (tx) => {
    const { entry, origen, salidaA, catalogo } = await montar(tx);
    // La ficha dice 20, pero la tanda se guardo a otro precio: se simula que el insumo subio.
    await tx.portioningEntry.update({ where: { id: entry.id }, data: { unitCost: "11" } });

    await editarTransformacion(tx, quien, entry.id, catalogo, {
      dateRaw: HOY,
      sourceProductId: origen.id,
      initialQty: "12",
      comment: null,
      filas: [{ productId: salidaA.id, qty: "8", ref: "1" }],
    });

    const despues = await tx.portioningEntry.findUnique({ where: { id: entry.id } });
    ok(
      new Decimal(despues?.unitCost.toString() ?? "0").equals(11),
      `corregir el peso no revalua la tanda (quedo en ${despues?.unitCost.toString()})`,
    );
  });

  // ----------------------------------------------------------------------------------------
  await enTransaccion("Cambiar el producto que entro si revalua", async (tx) => {
    const { entry, salidaA, otroOrigen, catalogo } = await montar(tx);

    await editarTransformacion(tx, quien, entry.id, catalogo, {
      dateRaw: HOY,
      sourceProductId: otroOrigen.id,
      initialQty: "10",
      comment: null,
      filas: [{ productId: salidaA.id, qty: "8", ref: "1" }],
    });

    const despues = await tx.portioningEntry.findUnique({ where: { id: entry.id } });
    ok(despues?.productId === otroOrigen.id, "el producto que entro cambio");
    ok(
      new Decimal(despues?.unitCost.toString() ?? "0").equals(50),
      `tomo el costo del producto nuevo (quedo en ${despues?.unitCost.toString()})`,
    );
  });

  // ----------------------------------------------------------------------------------------
  await enTransaccion("Quitar una salida le devuelve su costo al producto", async (tx) => {
    const { entry, origen, salidaA, salidaB, catalogo } = await montar(tx, { dosSalidas: true });

    // B quedo costeado por esta transformacion y no tiene ninguna otra.
    await tx.product.update({ where: { id: salidaB.id }, data: { currentUnitCost: "20" } });

    const r = await editarTransformacion(tx, quien, entry.id, catalogo, {
      dateRaw: HOY,
      sourceProductId: origen.id,
      initialQty: "10",
      comment: null,
      filas: [{ productId: salidaA.id, qty: "8", ref: "1" }],
    });
    ok(!r.error, `no devuelve error (${r.error ?? "sin error"})`);

    const b = await tx.product.findUnique({
      where: { id: salidaB.id },
      select: { currentUnitCost: true, currentUnitCostUpdatedAt: true },
    });
    ok(
      new Decimal(b?.currentUnitCost.toString() ?? "-1").isZero(),
      `el producto que se quito ya no carga un costo que nadie sostiene (quedo en ${b?.currentUnitCost.toString()})`,
    );
    ok(b?.currentUnitCostUpdatedAt === null, "y se le quito la fecha del costo");

    const quedan = await tx.portioningOutput.findMany({
      where: { portioningEntryId: entry.id },
      select: { productId: true },
    });
    ok(quedan.length === 1 && quedan[0].productId === salidaA.id, "solo quedo la salida que si va");
  });

  // ----------------------------------------------------------------------------------------
  await enTransaccion("La bitacora dice que cambio", async (tx) => {
    const { entry, origen, salidaA, catalogo } = await montar(tx);

    await editarTransformacion(tx, quien, entry.id, catalogo, {
      dateRaw: HOY,
      sourceProductId: origen.id,
      initialQty: "15",
      comment: null,
      filas: [{ productId: salidaA.id, qty: "8", ref: "1" }],
    });

    const anotaciones = await tx.portioningActivity.findMany({
      where: { organizationId: tienda.organizationId, folio: entry.folio },
      select: { id: true, type: true, message: true, createdByUserId: true },
    });
    for (const a of anotaciones) creados.bitacora.push(a.id);

    ok(anotaciones.length === 1, `quedo una anotacion (hubo ${anotaciones.length})`);
    ok(anotaciones[0]?.type === "EDITADA", "marcada como correccion");
    ok(
      anotaciones[0]?.message.includes("10") === true &&
        anotaciones[0]?.message.includes("15") === true,
      `dice de cuanto a cuanto ("${anotaciones[0]?.message ?? ""}")`,
    );
    ok(anotaciones[0]?.createdByUserId === (usuario?.id ?? null), "y quien lo movio");
  });

  // ----------------------------------------------------------------------------------------
  await enTransaccion("Guardar sin cambiar nada no ensucia la bitacora", async (tx) => {
    const { entry, origen, salidaA, catalogo } = await montar(tx);

    const r = await editarTransformacion(tx, quien, entry.id, catalogo, {
      dateRaw: HOY,
      sourceProductId: origen.id,
      initialQty: "10",
      comment: null,
      filas: [{ productId: salidaA.id, qty: "8", ref: "1" }],
    });

    ok(!r.error, "no devuelve error");
    const anotaciones = await tx.portioningActivity.count({
      where: { organizationId: tienda.organizationId, folio: entry.folio },
    });
    ok(anotaciones === 0, `no anoto nada (hubo ${anotaciones})`);
  });

  // ----------------------------------------------------------------------------------------
  await enTransaccion("Un periodo cerrado no se deja tocar", async (tx) => {
    const { entry, origen, salidaA, catalogo } = await montar(tx, { fecha: "2026-01-15" });

    const cierre = await tx.cierreDePeriodo.create({
      data: {
        organizationId: tienda.organizationId,
        sucursalId: tienda.id,
        hasta: new Date("2026-01-31T00:00:00.000Z"),
      },
      select: { id: true },
    });
    creados.cierres.push(cierre.id);

    const r = await editarTransformacion(tx, quien, entry.id, catalogo, {
      dateRaw: "2026-01-15",
      sourceProductId: origen.id,
      initialQty: "99",
      comment: null,
      filas: [{ productId: salidaA.id, qty: "8", ref: "1" }],
    });
    ok(Boolean(r.error), `la rechaza (${r.error ?? "NO la rechazo"})`);

    const despues = await tx.portioningEntry.findUnique({ where: { id: entry.id } });
    ok(despues?.initialQty.toString() === "10", "y no guardo nada");
  });

  // ----------------------------------------------------------------------------------------
  await enTransaccion("Tampoco se puede meter una transformacion a un periodo cerrado", async (tx) => {
    const { entry, origen, salidaA, catalogo } = await montar(tx, { fecha: "2026-03-10" });

    const cierre = await tx.cierreDePeriodo.create({
      data: {
        organizationId: tienda.organizationId,
        sucursalId: tienda.id,
        hasta: new Date("2026-02-28T00:00:00.000Z"),
      },
      select: { id: true },
    });
    creados.cierres.push(cierre.id);

    const r = await editarTransformacion(tx, quien, entry.id, catalogo, {
      dateRaw: "2026-02-10",
      sourceProductId: origen.id,
      initialQty: "10",
      comment: null,
      filas: [{ productId: salidaA.id, qty: "8", ref: "1" }],
    });
    ok(Boolean(r.error), `la rechaza (${r.error ?? "NO la rechazo"})`);
  });

  // ----------------------------------------------------------------------------------------
  if (otraSucursal) {
    await enTransaccion("La transformacion de otra sucursal no se ve", async (tx) => {
      const { entry, origen, salidaA, catalogo } = await montar(tx, {
        sucursalId: otraSucursal.id,
      });

      const r = await editarTransformacion(tx, quien, entry.id, catalogo, {
        dateRaw: HOY,
        sourceProductId: origen.id,
        initialQty: "99",
        comment: null,
        filas: [{ productId: salidaA.id, qty: "8", ref: "1" }],
      });
      ok(r.error === "Transformacion no encontrada.", `la rechaza (${r.error ?? "NO la rechazo"})`);

      const despues = await tx.portioningEntry.findUnique({ where: { id: entry.id } });
      ok(despues?.initialQty.toString() === "10", "y no la toco");
    });
  }

  // ----------------------------------------------------------------------------------------
  await enTransaccion("Sin salidas no se guarda", async (tx) => {
    const { entry, origen, catalogo } = await montar(tx);
    const r = await editarTransformacion(tx, quien, entry.id, catalogo, {
      dateRaw: HOY,
      sourceProductId: origen.id,
      initialQty: "10",
      comment: null,
      filas: [],
    });
    ok(Boolean(r.error), `la rechaza (${r.error ?? "NO la rechazo"})`);
  });

  // ----------------------------------------------------------------------------------------
  await enTransaccion("El mismo producto dos veces no se guarda", async (tx) => {
    const { entry, origen, salidaA, catalogo } = await montar(tx);
    const r = await editarTransformacion(tx, quien, entry.id, catalogo, {
      dateRaw: HOY,
      sourceProductId: origen.id,
      initialQty: "10",
      comment: null,
      filas: [
        { productId: salidaA.id, qty: "4", ref: "1" },
        { productId: salidaA.id, qty: "4", ref: "1" },
      ],
    });
    ok(r.error?.includes("dos veces") === true, `la rechaza (${r.error ?? "NO la rechazo"})`);
  });

  // ----------------------------------------------------------------------------------------
  await enTransaccion("Lo que entra no puede salir", async (tx) => {
    const { entry, origen, catalogo } = await montar(tx);
    const r = await editarTransformacion(tx, quien, entry.id, catalogo, {
      dateRaw: HOY,
      sourceProductId: origen.id,
      initialQty: "10",
      comment: null,
      filas: [{ productId: origen.id, qty: "8", ref: "1" }],
    });
    ok(Boolean(r.error), `la rechaza (${r.error ?? "NO la rechazo"})`);
  });

  // ----------------------------------------------------------------------------------------
  await enTransaccion("Cero no es una cantidad", async (tx) => {
    const { entry, origen, salidaA, catalogo } = await montar(tx);
    const r = await editarTransformacion(tx, quien, entry.id, catalogo, {
      dateRaw: HOY,
      sourceProductId: origen.id,
      initialQty: "0",
      comment: null,
      filas: [{ productId: salidaA.id, qty: "8", ref: "1" }],
    });
    ok(Boolean(r.error), `la rechaza (${r.error ?? "NO la rechazo"})`);
  });

  // ----------------------------------------------------------------------------------------
  await enTransaccion("Una fecha que no existe se rechaza", async (tx) => {
    const { entry, origen, salidaA, catalogo } = await montar(tx);
    const r = await editarTransformacion(tx, quien, entry.id, catalogo, {
      dateRaw: "no es fecha",
      sourceProductId: origen.id,
      initialQty: "10",
      comment: null,
      filas: [{ productId: salidaA.id, qty: "8", ref: "1" }],
    });
    ok(Boolean(r.error), `la rechaza (${r.error ?? "NO la rechazo"})`);
  });

  // ----------------------------------------------------------------------------------------
  await enTransaccion("Las transformaciones viejas de receta no se dejan corregir", async (tx) => {
    const { entry, origen, salidaA, catalogo } = await montar(tx);
    // Asi se guardaban antes: sin productId ni qty, con la receta en su lugar.
    await tx.portioningOutput.deleteMany({ where: { portioningEntryId: entry.id } });
    await tx.portioningOutput.create({
      data: { portioningEntryId: entry.id, portions: 10, realUnitCost: "25", sortOrder: 0 },
    });

    const r = await editarTransformacion(tx, quien, entry.id, catalogo, {
      dateRaw: HOY,
      sourceProductId: origen.id,
      initialQty: "20",
      comment: null,
      filas: [{ productId: salidaA.id, qty: "8", ref: "1" }],
    });
    ok(r.error?.includes("de las viejas") === true, `la rechaza (${r.error ?? "NO la rechazo"})`);
  });

  // ----------------------------------------------------------------------------------------
  console.log("\nComprobando que no quedo nada (por id, no por nombre)");
  const [productos, transformaciones, cierres, bitacora] = await Promise.all([
    prisma.product.count({ where: { id: { in: creados.productos } } }),
    prisma.portioningEntry.count({ where: { id: { in: creados.transformaciones } } }),
    prisma.cierreDePeriodo.count({ where: { id: { in: creados.cierres } } }),
    prisma.portioningActivity.count({ where: { id: { in: creados.bitacora } } }),
  ]);
  ok(productos === 0, `0 de ${creados.productos.length} productos sobrevivieron`);
  ok(
    transformaciones === 0,
    `0 de ${creados.transformaciones.length} transformaciones sobrevivieron`,
  );
  ok(cierres === 0, `0 de ${creados.cierres.length} cierres sobrevivieron`);
  ok(bitacora === 0, `0 de ${creados.bitacora.length} anotaciones sobrevivieron`);

  console.log(fallas === 0 ? "\ntodo bien" : `\n${fallas} fallas`);
  if (fallas > 0) process.exitCode = 1;
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
