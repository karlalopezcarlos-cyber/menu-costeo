/**
 * Transformar una MEZCLA: que salga de la que ya estaba hecha, y que lo que falte se produzca.
 *
 *   npx --no-install tsx --env-file=.env scripts/prueba-mezclas-en-transformacion.ts
 *
 * Dos mitades. La PURA no toca la base: prueba el reparto, que es donde se decide el dinero.
 * La de BASE escribe de verdad --mezclas, productos, producciones, transformaciones-- y lo
 * revienta todo al final con un rollback, asi que no deja nada en produccion.
 *
 * Lo que se afirma, y por que importa:
 *
 *  1. Si hay mezcla hecha de sobra, NO se produce nada. Volver a producirla descontaria la
 *     molida dos veces, que es justo lo que Karla queria evitar al elegir esta opcion.
 *  2. Si no hay nada hecho, se produce todo, y ESA produccion es la que descuenta los
 *     ingredientes. Es lo que le permite no registrar la produccion primero.
 *  3. Si hay algo pero no alcanza, se reparte, y el costo que se congela es el PROMEDIO
 *     PONDERADO de los dos. Ni el viejo ni el de hoy: la mezcla de ambos.
 *  4. Una existencia negativa no se toma como disponible. Tomar de un inventario ya en rojo
 *     lo hundiria mas y cobraria un costo que no existe.
 *  5. EN LA BASE: despues de transformar, la Auditoria de la mezcla cuadra --lo producido menos
 *     lo transformado-- y los ingredientes bajaron exactamente lo que la receta pide por lo
 *     producido, ni mas ni menos.
 *  6. EN LA BASE: borrar la transformacion deshace la produccion que ella hizo, y los
 *     ingredientes vuelven a donde estaban. Si no, quedarian descontados por algo que ya no
 *     existe.
 *  7. Las subrecetas ANIDADAS se resuelven solas: una mezcla que lleva otra mezcla descuenta
 *     los ingredientes del fondo. PREPARADO GRINGA lleva PREPARADO PETROLEO, que lleva JUGO DE
 *     LIMON, asi que esto no es un caso inventado.
 */
import Decimal from "decimal.js";
import { prisma } from "../lib/prisma";
import { repartirMezcla, planDeMezcla, costoActualPorUnidad } from "../lib/transformaciones/mezclas";
import { computeInventarioAlCorte } from "../lib/kardex";
import { loadOrgRecipeGraph } from "../lib/costing";

let ok = 0;
const fallas: string[] = [];
function afirmar(condicion: boolean, mensaje: string) {
  if (condicion) ok++;
  else fallas.push(mensaje);
}
function casi(a: Decimal | number, b: number, mensaje: string, tol = 0.0001) {
  const v = a instanceof Decimal ? a.toNumber() : a;
  afirmar(Math.abs(v - b) < tol, `${mensaje} (esperaba ${b}, dio ${v})`);
}

const D = (n: number | string) => new Decimal(n);

// ---------------------------------------------------------------- lo puro
function loPuro() {
  // 1. Alcanza con lo que hay: no se produce nada.
  const deSobra = repartirMezcla(D(1), D(5), D(80), D(100));
  casi(deSobra.deLaExistencia, 1, "con 5 kg hechos y 1 que entra, sale de lo hecho");
  casi(deSobra.aProducir, 0, "con 5 kg hechos no hay que producir");
  casi(deSobra.costoPonderado, 80, "el costo es el de la mezcla que ya estaba hecha");

  // 2. No hay nada: se produce todo, al costo de hoy.
  const nada = repartirMezcla(D(1), D(0), D(0), D(100));
  casi(nada.deLaExistencia, 0, "sin mezcla hecha no sale nada de la existencia");
  casi(nada.aProducir, 1, "sin mezcla hecha se produce todo");
  casi(nada.costoPonderado, 100, "producida hoy, cuesta lo de hoy");

  // 3. Lo mixto: 0.4 hechos a 80, 0.6 producidos a 100 -> 0.4*80 + 0.6*100 = 92.
  const mixto = repartirMezcla(D(1), D(0.4), D(80), D(100));
  casi(mixto.deLaExistencia, 0.4, "se usa lo poco que habia");
  casi(mixto.aProducir, 0.6, "y se produce el resto");
  casi(mixto.costoPonderado, 92, "el costo es el promedio ponderado de los dos");

  // 4. Existencia negativa: no se toma nada de ahi.
  const enRojo = repartirMezcla(D(1), D(-3), D(80), D(100));
  casi(enRojo.deLaExistencia, 0, "de una existencia negativa no se toma nada");
  casi(enRojo.aProducir, 1, "con existencia negativa se produce todo");
  casi(enRojo.costoPonderado, 100, "y cuesta lo de hoy");

  // 5. Sin costo de receta no se regala el producto.
  const sinCosto = repartirMezcla(D(1), D(0), D(0), null);
  afirmar(sinCosto.costoIncompleto, "sin costo de receta se avisa que esta incompleto");
  const sinCostoConBase = repartirMezcla(D(2), D(1), D(50), null);
  casi(sinCostoConBase.costoPonderado, 50, "sin costo de receta se vale del de la existencia");

  console.log(`Lo puro: ${ok} afirmaciones pasaron.`);
}

// ------------------------------------------------------------ contra la base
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

async function contraLaBase() {
  const suc = await prisma.sucursal.findFirst({
    where: { organization: { sucursales: { some: {} } } },
    select: { id: true, name: true, organizationId: true, organization: { select: { name: true } } },
    orderBy: { name: "asc" },
  });
  if (!suc) throw new Error("No hay ninguna sucursal para probar.");
  console.log(`\nProbando en ${suc.organization.name} / ${suc.name}`);

  const transformacionesAntes = await prisma.portioningEntry.count();
  const produccionesAntes = await prisma.productionEntry.count();

  await sinDejarRastro(async (tx) => {
    const sello = `PRUEBA-${Date.now()}`;
    const org = suc.organizationId;

    const producto = async (name: string, costo: string) =>
      (
        await tx.product.create({
          data: {
            organizationId: org,
            name: `${sello} ${name}`,
            baseUnit: "KG",
            currentUnitCost: costo,
            yieldPercentage: "100",
          },
          select: { id: true },
        })
      ).id;

    // Los insumos del fondo.
    const molida = await producto("MOLIDA", "150");
    const tocino = await producto("TOCINO", "200");
    // El producto que sale: una porcion de hamburguesa.
    const porcion = await producto("HAMBURGUESA 110 G", "0");

    // La mezcla: 1 kg rinde 1 kg, con 0.8 de molida y 0.2 de tocino.
    // Cuesta 0.8*150 + 0.2*200 = 120 + 40 = 160 por kilo.
    const mezcla = await tx.recipe.create({
      data: {
        organizationId: org,
        sucursalId: suc.id,
        name: `${sello} MEZCLA DE HAMBURGUESA`,
        yieldQty: "1",
        yieldUnit: "KG",
        isMenuItem: false,
        items: {
          create: [
            { productId: molida, quantity: "0.8", unit: "KG", sortOrder: 0 },
            { productId: tocino, quantity: "0.2", unit: "KG", sortOrder: 1 },
          ],
        },
      },
      select: { id: true },
    });

    const grafo = await loadOrgRecipeGraph(org, suc.id, undefined, tx);
    const costoHoy = costoActualPorUnidad(mezcla.id, grafo);
    casi(costoHoy ?? D(0), 160, "la mezcla cuesta la suma de sus ingredientes");

    const hoy = new Date().toISOString().slice(0, 10);
    const fecha = new Date(`${hoy}T00:00:00.000Z`);

    // --- 2. Sin nada hecho: el plan dice producirlo todo ---------------------------------
    const planVacio = await planDeMezcla(tx, {
      organizationId: org,
      sucursalId: suc.id,
      subRecipeId: mezcla.id,
      cantidad: D(1),
      fecha: hoy,
      warehouseId: null,
    });
    casi(planVacio.aProducir, 1, "sin mezcla hecha, el plan produce todo");
    casi(planVacio.costoPonderado, 160, "y la valua al costo de hoy");

    // --- 5. Transformar: 1 kg de mezcla -> 9 porciones ------------------------------------
    const folio = 900000 + Math.floor(Math.random() * 90000);
    const entry = await tx.portioningEntry.create({
      data: {
        organizationId: org,
        sucursalId: suc.id,
        folio,
        type: "PORTIONING",
        date: fecha,
        subRecipeId: mezcla.id,
        initialQty: "1",
        unitCost: planVacio.costoPonderado.toDecimalPlaces(6).toString(),
        realYieldPct: "99",
        outputs: {
          create: [
            {
              productId: porcion,
              qty: "9",
              refQtyPerUnit: "0.11",
              realUnitCost: "17.77",
              sortOrder: 0,
            },
          ],
        },
      },
      select: { id: true },
    });

    await tx.productionEntry.create({
      data: {
        organizationId: org,
        sucursalId: suc.id,
        folio: folio + 1,
        subRecipeId: mezcla.id,
        date: fecha,
        quantity: planVacio.aProducir.toDecimalPlaces(4).toString(),
        unit: "KG",
        unitCost: planVacio.costoDeHoy.toDecimalPlaces(6).toString(),
        portioningEntryId: entry.id,
      },
    });

    const despues = await computeInventarioAlCorte(
      org,
      suc.id,
      hoy,
      { catalogoCompleto: true },
      tx,
    );
    const filaMezcla = despues.rows.find(
      (r) => r.articuloTipo === "subreceta" && r.articuloId === mezcla.id,
    );
    casi(
      filaMezcla?.saldo ?? -999,
      0,
      "produjo 1 y transformo 1: a la mezcla no le queda nada ni le sobra nada",
    );

    const filaMolida = despues.rows.find((r) => r.articuloId === molida);
    const filaTocino = despues.rows.find((r) => r.articuloId === tocino);
    casi(filaMolida?.saldo ?? 999, -0.8, "la molida bajo lo que la receta pide por 1 kg");
    casi(filaTocino?.saldo ?? 999, -0.2, "el tocino bajo lo que la receta pide por 1 kg");

    const filaPorcion = despues.rows.find((r) => r.articuloId === porcion);
    casi(filaPorcion?.saldo ?? 0, 9, "entraron las 9 porciones");

    // --- 1. Con mezcla de sobra: no se produce --------------------------------------------
    await tx.productionEntry.create({
      data: {
        organizationId: org,
        sucursalId: suc.id,
        folio: folio + 2,
        subRecipeId: mezcla.id,
        date: fecha,
        quantity: "5",
        unit: "KG",
        unitCost: "160",
      },
    });
    const planConStock = await planDeMezcla(tx, {
      organizationId: org,
      sucursalId: suc.id,
      subRecipeId: mezcla.id,
      cantidad: D(2),
      fecha: hoy,
      warehouseId: null,
    });
    casi(planConStock.deLaExistencia, 2, "con 5 kg hechos, los 2 salen de ahi");
    casi(planConStock.aProducir, 0, "y no se produce nada mas");

    // --- 3. Lo mixto ----------------------------------------------------------------------
    const planMixto = await planDeMezcla(tx, {
      organizationId: org,
      sucursalId: suc.id,
      subRecipeId: mezcla.id,
      cantidad: D(8),
      fecha: hoy,
      warehouseId: null,
    });
    casi(planMixto.deLaExistencia, 5, "de 8 que entran, 5 ya estaban hechos");
    casi(planMixto.aProducir, 3, "y los otros 3 se producen");

    // --- 6. Borrar la transformacion deshace su produccion --------------------------------
    // Se mide el ANTES y el DESPUES, no el absoluto: para este punto la prueba ya metio una
    // produccion de 5 kg aparte --que gasta 4 kg de molida y NO debe deshacerse-- y afirmar un
    // cero aqui estaria exigiendo que borrar la transformacion se llevara tambien lo ajeno.
    const antesDeBorrar = await computeInventarioAlCorte(
      org,
      suc.id,
      hoy,
      { catalogoCompleto: true },
      tx,
    );
    const molidaAntes = antesDeBorrar.rows.find((r) => r.articuloId === molida)?.saldo ?? 0;

    await tx.portioningEntry.delete({ where: { id: entry.id } });
    const colgadas = await tx.productionEntry.count({ where: { portioningEntryId: entry.id } });
    afirmar(colgadas === 0, `quedaron ${colgadas} producciones huerfanas tras borrar`);

    const alBorrar = await computeInventarioAlCorte(
      org,
      suc.id,
      hoy,
      { catalogoCompleto: true },
      tx,
    );
    const molidaDespues = alBorrar.rows.find((r) => r.articuloId === molida)?.saldo ?? 0;
    casi(
      molidaDespues - molidaAntes,
      0.8,
      "borrada la transformacion, volvio la molida que gasto su produccion (0.8) y nada mas",
    );
    const mezclaAlBorrar = alBorrar.rows.find(
      (r) => r.articuloTipo === "subreceta" && r.articuloId === mezcla.id,
    );
    casi(
      mezclaAlBorrar?.saldo ?? -999,
      5,
      "y la mezcla se queda con los 5 kg que se produjeron aparte, sin tocar",
    );

    // --- 7. Mezcla ANIDADA ------------------------------------------------------------------
    // Una salsa que lleva 0.5 kg de la mezcla de arriba y 0.1 de tocino. 1 kg de salsa deberia
    // costar 0.5*160 + 0.1*200 = 80 + 20 = 100, bajando hasta la molida del fondo.
    const salsa = await tx.recipe.create({
      data: {
        organizationId: org,
        sucursalId: suc.id,
        name: `${sello} SALSA CON MEZCLA`,
        yieldQty: "1",
        yieldUnit: "KG",
        isMenuItem: false,
        items: {
          create: [
            { subRecipeId: mezcla.id, quantity: "0.5", unit: "KG", sortOrder: 0 },
            { productId: tocino, quantity: "0.1", unit: "KG", sortOrder: 1 },
          ],
        },
      },
      select: { id: true },
    });
    const grafo2 = await loadOrgRecipeGraph(org, suc.id, undefined, tx);
    casi(
      costoActualPorUnidad(salsa.id, grafo2) ?? D(0),
      100,
      "una mezcla que lleva otra mezcla se costea hasta el fondo",
    );
  });

  const transformacionesDespues = await prisma.portioningEntry.count();
  const produccionesDespues = await prisma.productionEntry.count();
  afirmar(
    transformacionesDespues === transformacionesAntes,
    `la prueba dejo transformaciones: habia ${transformacionesAntes}, quedaron ${transformacionesDespues}`,
  );
  afirmar(
    produccionesDespues === produccionesAntes,
    `la prueba dejo producciones: habia ${produccionesAntes}, quedaron ${produccionesDespues}`,
  );
  const coladas = await prisma.recipe.count({ where: { name: { startsWith: "PRUEBA-" } } });
  afirmar(coladas === 0, `quedaron ${coladas} recetas de prueba en la base`);
}

async function main() {
  loPuro();
  await contraLaBase();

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
