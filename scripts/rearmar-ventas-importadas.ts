/**
 * Rearma las ventas importadas desde los renglones de los archivos originales.
 *
 * Hace falta por el defecto de la llave unica: `daily_sales` era unica por
 * (negocio, platillo, fecha), sin sucursal. Como las sucursales de un negocio comparten el
 * catalogo, la segunda importacion del dia ACTUALIZABA el renglon de la otra sucursal, y borrar
 * ese dia en una se llevaba las ventas de la otra. Lo que se perdio asi no vuelve solo.
 *
 * Los renglones de los archivos (`import_rows`) SI se guardaron, asi que la venta se puede
 * reconstruir exacta, con la misma regla que usa la app: de un platillo en un dia cuenta solo
 * la importacion mas reciente que lo traiga, y dentro de esa se suman sus renglones con precio
 * promedio ponderado.
 *
 * Por omision solo ENSAYA y no escribe nada:
 *
 *   npx --no-install tsx --env-file=.env scripts/rearmar-ventas-importadas.ts
 *
 * Para que escriba de verdad, se le agrega --aplicar.
 *
 * Candados:
 *   - No toca ventas capturadas a mano (source "manual"); esas manda la persona, no el archivo.
 *   - No toca un dia que ya tenga deposito: ese dinero ya cuadro.
 *   - Si un platillo-dia no tiene renglones importados, no lo borra. Repara de menos, nunca
 *     de mas.
 */
import { Decimal } from "../generated/prisma/internal/prismaNamespace";
import { prisma } from "../lib/prisma";

const APLICAR = process.argv.includes("--aplicar");

type Esperado = {
  organizationId: string;
  sucursalId: string;
  recipeId: string;
  date: Date;
  cantidad: Decimal;
  dinero: Decimal;
  batchId: string;
  batchCreatedAt: Date;
};

const pesos = (n: number) => n.toLocaleString("es-MX", { style: "currency", currency: "MXN" });

function precioDe(e: { cantidad: Decimal; dinero: Decimal }): string {
  if (e.cantidad.isZero()) return "0";
  return e.dinero.dividedBy(e.cantidad).toDecimalPlaces(2).toString();
}

async function main() {
  const filas = await prisma.importRow.findMany({
    where: { status: "MATCHED", date: { not: null }, matchedRecipeId: { not: null } },
    select: {
      matchedRecipeId: true,
      date: true,
      quantitySold: true,
      unitPrice: true,
      importBatchId: true,
      importBatch: { select: { createdAt: true, organizationId: true, sucursalId: true } },
    },
  });
  console.log(`${filas.length} renglones importados vivos en toda la base.`);

  // Misma regla que recomputeDailySale: por (sucursal, platillo, dia) cuenta solo la
  // importacion mas reciente; dentro de esa, los renglones se suman.
  const esperado = new Map<string, Esperado>();
  for (const f of filas) {
    const clave = `${f.importBatch.sucursalId}|${f.matchedRecipeId}|${f.date!.toISOString()}`;
    const qty = new Decimal(f.quantitySold.toString());
    const dinero = qty.times(new Decimal(f.unitPrice.toString()));
    const actual = esperado.get(clave);

    if (!actual) {
      esperado.set(clave, {
        organizationId: f.importBatch.organizationId,
        sucursalId: f.importBatch.sucursalId,
        recipeId: f.matchedRecipeId!,
        date: f.date!,
        cantidad: qty,
        dinero,
        batchId: f.importBatchId,
        batchCreatedAt: f.importBatch.createdAt,
      });
      continue;
    }
    if (f.importBatch.createdAt > actual.batchCreatedAt) {
      actual.batchId = f.importBatchId;
      actual.batchCreatedAt = f.importBatch.createdAt;
      actual.cantidad = qty;
      actual.dinero = dinero;
    } else if (f.importBatchId === actual.batchId) {
      actual.cantidad = actual.cantidad.plus(qty);
      actual.dinero = actual.dinero.plus(dinero);
    }
  }
  console.log(`${esperado.size} combinaciones (sucursal, platillo, dia) que deberian existir.\n`);

  const dias = [...new Set([...esperado.values()].map((e) => e.date.toISOString()))].map(
    (d) => new Date(d),
  );
  const existentes = await prisma.dailySale.findMany({
    where: { date: { in: dias } },
    select: {
      id: true,
      sucursalId: true,
      recipeId: true,
      date: true,
      quantitySold: true,
      unitPrice: true,
      source: true,
    },
  });
  const porClave = new Map(
    existentes.map((v) => [`${v.sucursalId}|${v.recipeId}|${v.date.toISOString()}`, v]),
  );
  const depositos = new Set(
    (
      await prisma.saleDeposit.findMany({
        where: { date: { in: dias } },
        select: { sucursalId: true, date: true },
      })
    ).map((d) => `${d.sucursalId}|${d.date.toISOString()}`),
  );
  const nombres = new Map(
    (await prisma.sucursal.findMany({ select: { id: true, name: true } })).map((s) => [
      s.id,
      s.name,
    ]),
  );

  const crear: Esperado[] = [];
  const corregir: { id: string; e: Esperado }[] = [];
  let depositados = 0;
  let aMano = 0;
  let iguales = 0;

  for (const [clave, e] of esperado) {
    if (depositos.has(`${e.sucursalId}|${e.date.toISOString()}`)) {
      depositados++;
      continue;
    }
    const hay = porClave.get(clave);
    if (!hay) {
      crear.push(e);
      continue;
    }
    if (hay.source === "manual") {
      aMano++;
      continue;
    }
    const mismaCantidad = new Decimal(hay.quantitySold.toString()).equals(e.cantidad);
    const mismoPrecio = new Decimal(hay.unitPrice.toString()).equals(new Decimal(precioDe(e)));
    if (mismaCantidad && mismoPrecio) {
      iguales++;
      continue;
    }
    corregir.push({ id: hay.id, e });
  }

  const resumen = new Map<string, { crear: number; corregir: number; dinero: number }>();
  const anotar = (e: Esperado, campo: "crear" | "corregir") => {
    const k = `${e.date.toISOString().slice(0, 10)}  ${nombres.get(e.sucursalId) ?? e.sucursalId}`;
    const a = resumen.get(k) ?? { crear: 0, corregir: 0, dinero: 0 };
    a[campo]++;
    if (campo === "crear") a.dinero += Number(e.dinero);
    resumen.set(k, a);
  };
  for (const e of crear) anotar(e, "crear");
  for (const c of corregir) anotar(c.e, "corregir");

  console.log(`ya estaban bien: ${iguales}`);
  console.log(`se respetan por captura a mano: ${aMano}`);
  console.log(`se respetan por dia ya depositado: ${depositados}`);
  console.log(`\nPOR CREAR: ${crear.length}   POR CORREGIR: ${corregir.length}\n`);
  for (const [k, a] of [...resumen].sort()) {
    console.log(`  ${k}: crear ${a.crear} (${pesos(a.dinero)}), corregir ${a.corregir}`);
  }

  if (!APLICAR) {
    console.log("\nENSAYO: no se escribio nada. Agrega --aplicar para que lo haga.");
    return;
  }

  const TAMANO = 50;
  let creadas = 0;
  let corregidas = 0;
  for (let i = 0; i < crear.length; i += TAMANO) {
    const lote = crear.slice(i, i + TAMANO);
    await prisma.dailySale.createMany({
      data: lote.map((e) => ({
        organizationId: e.organizationId,
        sucursalId: e.sucursalId,
        recipeId: e.recipeId,
        date: e.date,
        quantitySold: e.cantidad.toString(),
        unitPrice: precioDe(e),
        source: "import",
        importBatchId: e.batchId,
      })),
    });
    creadas += lote.length;
  }
  for (let i = 0; i < corregir.length; i += TAMANO) {
    const lote = corregir.slice(i, i + TAMANO);
    await prisma.$transaction(
      lote.map((c) =>
        prisma.dailySale.update({
          where: { id: c.id },
          data: {
            quantitySold: c.e.cantidad.toString(),
            unitPrice: precioDe(c.e),
            source: "import",
            importBatchId: c.e.batchId,
          },
        }),
      ),
    );
    corregidas += lote.length;
  }
  console.log(`\nAPLICADO: ${creadas} ventas creadas, ${corregidas} corregidas.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
