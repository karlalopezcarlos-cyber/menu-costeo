/**
 * La venta diaria vive por SUCURSAL, no por negocio.
 *
 * Esta prueba existe por un error que costo dinero de verdad: la llave unica de `daily_sales`
 * era (negocio, platillo, fecha), sin sucursal. Como las sucursales de un mismo negocio
 * comparten el catalogo de platillos, no cabian las dos ventas del mismo platillo el mismo dia:
 * la segunda importacion ACTUALIZABA el renglon de la otra sucursal —sus cantidades, con el
 * nombre de la sucursal equivocada— y despues borrar ese dia en una sucursal se llevaba las
 * ventas de la otra. El 11/12/2026 se perdieron asi 41 de 62 renglones, $3,486.
 *
 * ESCRIBE, pero no deja nada: cada bloque corre dentro de una transaccion que se revienta a
 * proposito al final. Se corre a mano:
 *
 *   npx --no-install tsx --env-file=.env scripts/prueba-venta-por-sucursal.ts
 *
 * Cada comprobacion que DEBE fallar va en su propia transaccion: en Postgres, en cuanto un
 * comando falla dentro de una transaccion, los demas se rechazan hasta que termina.
 */
import { readFileSync } from "node:fs";
import { prisma } from "../lib/prisma";

let ok = 0;
const fallas: string[] = [];
function afirmar(condicion: boolean, mensaje: string) {
  if (condicion) ok++;
  else fallas.push(mensaje);
}

const SE_REVIENTA = "rollback a proposito";

async function sinDejarRastro<T>(
  fn: (tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0]) => Promise<T>,
  /**
   * Lo que se estaba comprobando. Si el bloque truena por un choque de llave unica, eso NO es
   * un error de la prueba: es el defecto. Se anota como falla con nombre y la prueba sigue, en
   * vez de reventar y dejar las demas comprobaciones sin correr.
   */
  queSeComprobaba?: string,
) {
  try {
    await prisma.$transaction(async (tx) => {
      await fn(tx);
      throw new Error(SE_REVIENTA);
    });
  } catch (e) {
    if (e instanceof Error && e.message === SE_REVIENTA) return;
    // P2002: la llave unica vieja rechaza la segunda sucursal.
    // 42P10: el upsert no encuentra la llave nueva porque el indice todavia no existe.
    const mensaje = e instanceof Error ? e.message : String(e);
    const porLaLlave =
      (typeof e === "object" && e !== null && (e as { code?: string }).code === "P2002") ||
      mensaje.includes("ON CONFLICT specification");
    if (porLaLlave && queSeComprobaba) {
      fallas.push(`${queSeComprobaba} (la base no tiene la llave con sucursal)`);
      return;
    }
    throw e;
  }
}

/** Un dia muy adelante: aunque todo se deshace, no se roza ningun dia que alguien use. */
const DIA = new Date("2027-06-15T00:00:00.000Z");

async function main() {
  // --- 1. La base: el indice nuevo esta y el viejo ya no ---
  const indices = (
    await prisma.$queryRawUnsafe<Record<string, string>[]>(
      `select indexname::text as n from pg_indexes where tablename = 'daily_sales'`,
    )
  ).map((r) => r.n);

  const nuevo = "daily_sales_organizationId_sucursalId_recipeId_date_key";
  const viejo = "daily_sales_organizationId_recipeId_date_key";
  afirmar(indices.includes(nuevo), `falta el indice unico nuevo (${nuevo}): aplica la migracion`);
  afirmar(!indices.includes(viejo), `el indice unico VIEJO sigue vivo (${viejo}): aplica la migracion`);
  if (!indices.includes(nuevo) || indices.includes(viejo)) {
    console.log("\nLa migracion 20261212200000_venta_por_sucursal no esta aplicada. Aplicala y vuelve a correr.\n");
  }

  // --- 2. Un negocio con dos sucursales y un platillo que las dos pueden vender ---
  const candidatos = await prisma.organization.findMany({
    where: { recipes: { some: {} } },
    select: {
      id: true,
      name: true,
      sucursales: { select: { id: true, name: true }, orderBy: { name: "asc" } },
      recipes: { select: { id: true, name: true }, take: 1 },
    },
  });
  const conDos = candidatos
    .filter((o) => o.sucursales.length >= 2 && o.recipes.length > 0)
    .sort((x, y) => y.sucursales.length - x.sucursales.length)[0];
  if (!conDos) {
    console.log("No hay negocio con dos sucursales y un platillo; nada que probar.");
    return;
  }
  const [a, b] = conDos.sucursales;
  const receta = conDos.recipes[0];
  console.log(`Negocio: ${conDos.name}`);
  console.log(`Sucursales: ${a.name} / ${b.name}`);
  console.log(`Platillo: ${receta.name}\n`);

  const venta = (sucursalId: string, cantidad: string, precio: string) => ({
    organizationId: conDos.id,
    sucursalId,
    recipeId: receta.id,
    date: DIA,
    quantitySold: cantidad,
    unitPrice: precio,
    source: "import",
  });

  // --- 3. Las DOS sucursales venden el mismo platillo el mismo dia: caben las dos ---
  await sinDejarRastro(async (tx) => {
    await tx.dailySale.deleteMany({ where: { organizationId: conDos.id, date: DIA } });
    await tx.dailySale.create({ data: venta(a.id, "21", "47.77") });
    await tx.dailySale.create({ data: venta(b.id, "4", "48.00") });

    const filas = await tx.dailySale.findMany({
      where: { organizationId: conDos.id, recipeId: receta.id, date: DIA },
      select: { sucursalId: true, quantitySold: true, unitPrice: true },
    });
    afirmar(filas.length === 2, `caben las dos ventas: esperaba 2 renglones, hay ${filas.length}`);

    const deA = filas.find((f) => f.sucursalId === a.id);
    const deB = filas.find((f) => f.sucursalId === b.id);
    afirmar(Number(deA?.quantitySold) === 21, `${a.name} conserva sus 21, dice ${deA?.quantitySold}`);
    afirmar(Number(deB?.quantitySold) === 4, `${b.name} conserva sus 4, dice ${deB?.quantitySold}`);
    afirmar(
      Number(deA?.unitPrice) === 47.77 && Number(deB?.unitPrice) === 48,
      "cada sucursal conserva SU precio, no el de la otra",
    );
  }, "caben las dos ventas del mismo platillo el mismo dia");

  // --- 4. Borrar el dia en una sucursal NO toca a la otra ---
  await sinDejarRastro(async (tx) => {
    await tx.dailySale.deleteMany({ where: { organizationId: conDos.id, date: DIA } });
    await tx.dailySale.create({ data: venta(a.id, "21", "47.77") });
    await tx.dailySale.create({ data: venta(b.id, "4", "48.00") });

    // La forma exacta del borrado de recomputeDailySale, ya con sucursal.
    await tx.dailySale.deleteMany({
      where: { organizationId: conDos.id, sucursalId: a.id, recipeId: receta.id, date: DIA, source: "import" },
    });

    const quedan = await tx.dailySale.findMany({
      where: { organizationId: conDos.id, recipeId: receta.id, date: DIA },
      select: { sucursalId: true },
    });
    afirmar(quedan.length === 1, `recalcular una sucursal deja la otra en pie: esperaba 1, hay ${quedan.length}`);
    afirmar(quedan[0]?.sucursalId === b.id, `la que quedo debe ser ${b.name}`);
  }, "borrar el dia en una sucursal no toca a la otra");

  // --- 5. Dentro de UNA sucursal sigue habiendo un solo renglon por platillo y dia ---
  let choco = false;
  await sinDejarRastro(async (tx) => {
    await tx.dailySale.deleteMany({ where: { organizationId: conDos.id, date: DIA } });
    await tx.dailySale.create({ data: venta(a.id, "21", "47.77") });
    try {
      await tx.dailySale.create({ data: venta(a.id, "9", "50.00") });
    } catch {
      choco = true;
    }
  });
  afirmar(choco, "dos ventas del mismo platillo, dia y sucursal deben seguir chocando");

  // --- 6. El upsert por la llave nueva actualiza, no duplica ---
  await sinDejarRastro(async (tx) => {
    await tx.dailySale.deleteMany({ where: { organizationId: conDos.id, date: DIA } });
    await tx.dailySale.create({ data: venta(a.id, "21", "47.77") });
    await tx.dailySale.upsert({
      where: {
        organizationId_sucursalId_recipeId_date: {
          organizationId: conDos.id, sucursalId: a.id, recipeId: receta.id, date: DIA,
        },
      },
      create: venta(a.id, "99", "1"),
      update: { quantitySold: "30" },
    });
    const filas = await tx.dailySale.findMany({
      where: { organizationId: conDos.id, recipeId: receta.id, date: DIA },
      select: { quantitySold: true },
    });
    afirmar(filas.length === 1, `el upsert actualiza: esperaba 1 renglon, hay ${filas.length}`);
    afirmar(Number(filas[0]?.quantitySold) === 30, `quedo en 30, dice ${filas[0]?.quantitySold}`);
  }, "el upsert por la llave nueva actualiza en vez de duplicar");

  // --- 7. El codigo ya no usa la llave vieja en ningun lado ---
  const fuentes = [
    "app/(app)/sales/actions.ts",
    "app/(app)/sales/aliases/actions.ts",
    "lib/import-processing.ts",
  ];
  for (const f of fuentes) {
    const texto = readFileSync(f, "utf8");
    afirmar(
      !/organizationId_recipeId_date\b/.test(texto),
      `${f} todavia busca la venta por la llave vieja (sin sucursal)`,
    );
  }
  const motor = readFileSync("lib/import-processing.ts", "utf8");
  afirmar(
    /deleteMany\(\{\s*where: \{ organizationId, sucursalId, recipeId, date, source: "import" \}/.test(motor),
    "el borrado de recomputeDailySale debe estar limitado a una sucursal",
  );

  console.log(`${ok} comprobaciones, ${fallas.length} fallas`);
  for (const f of fallas) console.log(`  FALLA: ${f}`);
  if (fallas.length > 0) process.exitCode = 1;
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
