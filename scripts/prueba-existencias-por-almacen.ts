/**
 * Existencias por almacen: que separar no cambie los totales y que cada almacen sea el suyo.
 *
 * ESCRIBE, pero no deja nada: cada bloque corre dentro de una transaccion que se revienta a
 * proposito al final, y el calculo recibe el cliente de ESA transaccion, que es la unica forma
 * de que vea lo que acaba de escribir. Se corre a mano:
 *
 *   npx --no-install tsx --env-file=.env scripts/prueba-existencias-por-almacen.ts
 *
 * Lo que de verdad se esta afirmando, y por que vale la pena afirmarlo:
 *
 *  1. Prender almacenes NO mueve un solo numero de los que ya se leen. Es la promesa de la
 *     etapa: la sucursal que ya venia operando crea su almacen, lo deja por omision, y todo
 *     sigue diciendo lo mismo.
 *  2. Un almacen nuevo nace VACIO y no hereda la existencia del de al lado.
 *  3. Una sola compra puede repartirse entre dos almacenes, que es el caso que la pidio.
 *  4. Un conteo de la panaderia no le cambia el saldo a la operacion. Esta es la que importa:
 *     sin repartir el calculo por almacen, contar un almacen dejaba a la sucursal ENTERA
 *     anclada en ese conteo y el resto del inventario se evaporaba.
 *  5. El almacen de una venta lo manda el PLATILLO, no la venta.
 *  6. Un id de almacen que no es de esta sucursal no filtra mal ni muestra de mas.
 *
 * Cada bloque va en su propia transaccion a proposito: un conteo o un PLU reasignado cambian el
 * punto de partida de los calculos que siguen, y mezclarlos en una sola transaccion haria que
 * cada bloque midiera las sobras del anterior en vez de lo suyo.
 */
import { prisma } from "../lib/prisma";
import { computeInventarioAlCorte, type CorteRow } from "../lib/kardex";
import { computeInventoryAudit, getTheoreticalStock } from "../lib/audit";
import { todayDateInputValue } from "../lib/date-inputs";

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
      // El calculo de existencias recorre el catalogo entero varias veces por bloque; con el
      // plazo de 5 s que trae Prisma por omision, la transaccion se cae sola antes de probar nada.
      { timeout: 300_000, maxWait: 20_000 },
    );
  } catch (e) {
    if (!(e instanceof Error) || e.message !== SE_REVIENTA) throw e;
  }
}

const clave = (r: { articuloTipo: string; articuloId: string }) => `${r.articuloTipo}:${r.articuloId}`;

function porArticulo(rows: CorteRow[]): Map<string, CorteRow> {
  return new Map(rows.map((r) => [clave(r), r]));
}

/** Casi: los saldos son flotantes y la suma de dos pedazos no cae al bit exacto. */
const casi = (a: number, b: number) => Math.abs(a - b) < 0.0001;

/** Articulo por articulo, los dos cortes dicen lo mismo. */
function mismoSaldo(a: CorteRow[], b: CorteRow[]): string | null {
  const mapaA = porArticulo(a);
  const mapaB = porArticulo(b);
  for (const [k, ra] of mapaA) {
    const rb = mapaB.get(k);
    if (!rb) return `${ra.articuloNombre} esta en uno y no en el otro`;
    if (!casi(ra.saldo, rb.saldo)) {
      return `${ra.articuloNombre}: ${ra.saldo} contra ${rb.saldo}`;
    }
  }
  for (const k of mapaB.keys()) {
    if (!mapaA.has(k)) return `${mapaB.get(k)!.articuloNombre} aparecio de la nada`;
  }
  return null;
}

const saldoDe = (rows: CorteRow[], articuloId: string) =>
  rows.find((r) => r.articuloId === articuloId)?.saldo ?? 0;

async function main() {
  const hoy = todayDateInputValue();

  // La sucursal con mas compras capturadas: es donde hay inventario de verdad que separar, y
  // donde una regresion se ve.
  const porSucursal = await prisma.purchase.groupBy({
    by: ["sucursalId"],
    _count: { _all: true },
    orderBy: { _count: { id: "desc" } },
    take: 1,
  });
  if (porSucursal.length === 0) {
    console.log("No hay compras capturadas en ninguna sucursal; nada que probar.");
    return;
  }
  const suc = await prisma.sucursal.findUniqueOrThrow({
    where: { id: porSucursal[0].sucursalId },
    select: { id: true, name: true, organizationId: true, defaultWarehouseId: true },
  });
  const org = suc.organizationId;
  console.log(`Probando en ${suc.name} (${porSucursal[0]._count._all} compras capturadas)\n`);

  // Dos productos distintos que esa sucursal de verdad compra, para repartirlos entre almacenes.
  const comprados = await prisma.purchase.findMany({
    where: { sucursalId: suc.id },
    distinct: ["productId"],
    orderBy: { purchaseDate: "desc" },
    take: 2,
    select: { productId: true, product: { select: { name: true, baseUnit: true } } },
  });
  if (comprados.length < 2) {
    console.log("Esa sucursal compra menos de dos productos distintos; nada que repartir.");
    return;
  }
  const [uno, dos] = comprados;

  const marca = `ZZPRUEBA-${Date.now()}`;
  const creados: string[] = [];

  /** Crea el par de almacenes de la prueba y deja el primero por omision. */
  async function prenderAlmacenes(tx: Tx) {
    const operacion = await tx.warehouse.create({
      data: { organizationId: org, name: `${marca}-OPERACION` },
      select: { id: true },
    });
    const panaderia = await tx.warehouse.create({
      data: { organizationId: org, name: `${marca}-PANADERIA` },
      select: { id: true },
    });
    creados.push(operacion.id, panaderia.id);
    await tx.warehouseSucursal.createMany({
      data: [
        { warehouseId: operacion.id, sucursalId: suc.id },
        { warehouseId: panaderia.id, sucursalId: suc.id },
      ],
    });
    await tx.sucursal.update({
      where: { id: suc.id },
      data: { defaultWarehouseId: operacion.id },
    });
    return { operacion: operacion.id, panaderia: panaderia.id };
  }

  const corte = (tx: Tx, warehouseId?: string) =>
    computeInventarioAlCorte(org, suc.id, hoy, { warehouseId }, tx);

  // --- 1, 2: prender almacenes no cambia nada, y el nuevo nace vacio ------------------------
  await sinDejarRastro(async (tx) => {
    const antes = await corte(tx);
    const { operacion, panaderia } = await prenderAlmacenes(tx);

    const todos = await corte(tx);
    const diferencia = mismoSaldo(antes.rows, todos.rows);
    afirmar(diferencia === null, `prender almacenes movio un saldo del total: ${diferencia}`);

    const enOperacion = await corte(tx, operacion);
    const d2 = mismoSaldo(antes.rows, enOperacion.rows);
    afirmar(d2 === null, `el almacen por omision no se llevo la historia vieja: ${d2}`);

    const enPanaderia = await corte(tx, panaderia);
    const conSaldo = enPanaderia.rows.filter((r) => !casi(r.saldo, 0));
    afirmar(
      conSaldo.length === 0,
      `el almacen nuevo nacio con existencia: ${conSaldo.slice(0, 3).map((r) => `${r.articuloNombre}=${r.saldo}`).join(", ")}`,
    );
  });

  // --- 3: una compra repartida entre dos almacenes -------------------------------------------
  await sinDejarRastro(async (tx) => {
    const { operacion, panaderia } = await prenderAlmacenes(tx);
    const antesOp = (await corte(tx, operacion)).rows;
    const antesPan = (await corte(tx, panaderia)).rows;
    const antesTodos = (await corte(tx)).rows;

    const folio = 900000 + Math.floor(Math.random() * 90000);
    const comun = {
      organizationId: org,
      sucursalId: suc.id,
      folio,
      purchaseDate: new Date(`${hoy}T00:00:00.000Z`),
      presentationLabel: "prueba",
      totalPrice: "100",
      computedUnitCost: "10",
    };
    // La presentacion se captura en la unidad base del producto para que no haya conversion de
    // por medio: lo que se afirma es el almacen, no las unidades.
    await tx.purchase.create({
      data: {
        ...comun,
        productId: uno.productId,
        presentationQty: "7",
        presentationUnit: uno.product.baseUnit,
        warehouseId: panaderia,
      },
    });
    await tx.purchase.create({
      data: {
        ...comun,
        productId: dos.productId,
        presentationQty: "5",
        presentationUnit: dos.product.baseUnit,
        warehouseId: operacion,
      },
    });

    const despuesOp = (await corte(tx, operacion)).rows;
    const despuesPan = (await corte(tx, panaderia)).rows;
    const despuesTodos = (await corte(tx)).rows;

    afirmar(
      casi(saldoDe(despuesPan, uno.productId), saldoDe(antesPan, uno.productId) + 7),
      `la panaderia no recibio las 7 de ${uno.product.name}`,
    );
    afirmar(
      casi(saldoDe(despuesPan, dos.productId), saldoDe(antesPan, dos.productId)),
      `a la panaderia le entro ${dos.product.name}, que fue a la operacion`,
    );
    afirmar(
      casi(saldoDe(despuesOp, dos.productId), saldoDe(antesOp, dos.productId) + 5),
      `la operacion no recibio las 5 de ${dos.product.name}`,
    );
    afirmar(
      casi(saldoDe(despuesOp, uno.productId), saldoDe(antesOp, uno.productId)),
      `a la operacion le entro ${uno.product.name}, que fue a la panaderia`,
    );
    afirmar(
      casi(saldoDe(despuesTodos, uno.productId), saldoDe(antesTodos, uno.productId) + 7) &&
        casi(saldoDe(despuesTodos, dos.productId), saldoDe(antesTodos, dos.productId) + 5),
      "el total no cuadra con la suma de los dos almacenes",
    );
  });

  // --- 4: el conteo de un almacen no le cambia el saldo al otro -------------------------------
  await sinDejarRastro(async (tx) => {
    const { operacion, panaderia } = await prenderAlmacenes(tx);
    const antesOp = (await corte(tx, operacion)).rows;
    const antesTodos = (await corte(tx)).rows;

    const conteo = await tx.inventoryCount.create({
      data: {
        organizationId: org,
        sucursalId: suc.id,
        warehouseId: panaderia,
        date: new Date(`${hoy}T00:00:00.000Z`),
      },
      select: { id: true },
    });
    await tx.inventoryCountItem.create({
      data: {
        inventoryCountId: conteo.id,
        productId: uno.productId,
        quantity: "100",
        unit: uno.product.baseUnit,
        unitCost: "10",
      },
    });

    const despuesPan = (await corte(tx, panaderia)).rows;
    afirmar(
      casi(saldoDe(despuesPan, uno.productId), 100),
      `el conteo de la panaderia no quedo como su saldo: ${saldoDe(despuesPan, uno.productId)}`,
    );

    const despuesOp = (await corte(tx, operacion)).rows;
    const d = mismoSaldo(antesOp, despuesOp);
    afirmar(d === null, `contar la panaderia le movio el saldo a la operacion: ${d}`);

    // Y en el total: el conteo de la panaderia suma 100 de ese producto y NO borra el resto.
    const despuesTodos = (await corte(tx)).rows;
    afirmar(
      casi(saldoDe(despuesTodos, uno.productId), saldoDe(antesTodos, uno.productId) + 100),
      `el total no sumo el conteo de la panaderia: ${saldoDe(despuesTodos, uno.productId)} contra ${saldoDe(antesTodos, uno.productId)} + 100`,
    );
    afirmar(
      casi(saldoDe(despuesTodos, dos.productId), saldoDe(antesTodos, dos.productId)),
      `contar la panaderia le movio ${dos.product.name} al total`,
    );
  });

  // --- 5: el almacen de la venta esta congelado, y es el que manda ----------------------------
  //
  // Las dos mitades de la misma regla, y la segunda es una regresion que ya paso:
  //
  //   a) cambiarle el almacen a un PLATILLO no toca lo que ya se vendio. Leer la receta al
  //      vuelo le cargaba a un almacen recien creado -sin conteo, o sea arrastrando desde el
  //      primer movimiento- TODAS las ventas viejas de ese platillo, mientras el almacen que
  //      las venia descontando solo soltaba las posteriores a su conteo. En TERRANOVA eso tiraba
  //      2.3 litros de aceite de oliva del inventario de la sucursal.
  //   b) la venta que SI trae almacen descuenta de ese almacen, y el total no se mueve: lo que
  //      una deja de gastar la otra lo gasta.
  //
  // La venta tiene que ser posterior al ultimo conteo de la sucursal. Una anterior queda fuera
  // de la ventana del almacen por omision (que arranca en su conteo) pero dentro de la del
  // almacen nuevo (que arranca en el primer movimiento), y entonces el total SI se mueve, con
  // razon: no es la misma ventana.
  const ultimoConteo = await prisma.inventoryCount.findFirst({
    where: { sucursalId: suc.id, date: { lte: new Date(`${hoy}T00:00:00.000Z`) } },
    orderBy: { date: "desc" },
    select: { date: true },
  });
  const vendido = await prisma.dailySale.findFirst({
    where: {
      sucursalId: suc.id,
      quantitySold: { gt: 0 },
      recipe: { items: { some: { productId: { not: null } } } },
      ...(ultimoConteo ? { date: { gt: ultimoConteo.date } } : {}),
    },
    orderBy: { date: "desc" },
    select: { id: true, recipeId: true, date: true, recipe: { select: { name: true } } },
  });

  if (!vendido) {
    fallas.push("no hay ninguna venta posterior al ultimo conteo: el bloque del PLU no se corrio");
  } else {
    await sinDejarRastro(async (tx) => {
      const { operacion, panaderia } = await prenderAlmacenes(tx);
      const antesOp = (await corte(tx, operacion)).rows;
      const antesPan = (await corte(tx, panaderia)).rows;
      const antesTodos = (await corte(tx)).rows;

      // (a) El ajuste del platillo no reescribe el pasado.
      await tx.recipe.update({ where: { id: vendido.recipeId }, data: { warehouseId: panaderia } });

      for (const [etiqueta, antes, wid] of [
        ["el total", antesTodos, undefined],
        ["la operacion", antesOp, operacion],
        ["la panaderia", antesPan, panaderia],
      ] as const) {
        const d = mismoSaldo(antes, (await corte(tx, wid)).rows);
        afirmar(
          d === null,
          `cambiarle el almacen a ${vendido.recipe.name} le movio ${etiqueta} a lo ya vendido: ${d}`,
        );
      }

      // (b) La venta que trae almacen si manda.
      await tx.dailySale.update({ where: { id: vendido.id }, data: { warehouseId: panaderia } });

      const despuesOp = (await corte(tx, operacion)).rows;
      const despuesPan = (await corte(tx, panaderia)).rows;
      const despuesTodos = (await corte(tx)).rows;

      const subioAlgo = despuesOp.some(
        (r) => saldoDe(antesOp, r.articuloId) !== 0 && r.saldo > saldoDe(antesOp, r.articuloId) + 0.0001,
      );
      const bajoAlgo = despuesPan.some((r) => r.saldo < saldoDe(antesPan, r.articuloId) - 0.0001);
      afirmar(subioAlgo, `la venta de ${vendido.recipe.name} no se solto de la operacion`);
      afirmar(bajoAlgo, `la venta de ${vendido.recipe.name} no se le descuento a la panaderia`);

      const d = mismoSaldo(antesTodos, despuesTodos);
      afirmar(d === null, `mover la venta de almacen cambio el total: ${d}`);
    });
  }

  // --- 6: un almacen que no es de esta sucursal no filtra mal -----------------------------------
  await sinDejarRastro(async (tx) => {
    const ajeno = await tx.warehouse.create({
      data: { organizationId: org, name: `${marca}-AJENO` },
      select: { id: true },
    });
    creados.push(ajeno.id);
    // A proposito NO se le marca esta sucursal.
    const pedido = (await corte(tx, ajeno.id)).rows;
    const todos = (await corte(tx)).rows;
    const d = mismoSaldo(todos, pedido);
    afirmar(
      d === null,
      `pedir un almacen que no es de esta sucursal devolvio algo distinto de todos: ${d}`,
    );
  });

  // --- 7: la Auditoria cuadra un almacen contra si mismo ---------------------------------------
  //
  // La Auditoria y el Pedido sugerido cuelgan del mismo clavo que las existencias: "el ultimo
  // conteo de la sucursal". Desde que un conteo es de un almacen, ese clavo no existe. Sin
  // repartir, contar la panaderia dejaba al Pedido sugerido calculando los 643 productos de la
  // sucursal sobre la hoja de la panaderia.
  const conteoBase = await prisma.inventoryCount.findFirst({
    where: { sucursalId: suc.id },
    orderBy: { date: "desc" },
    select: { id: true, date: true },
  });

  if (!conteoBase) {
    fallas.push("esa sucursal no tiene ningun conteo: el bloque de la Auditoria no se corrio");
  } else {
    await sinDejarRastro(async (tx) => {
      const antes = await computeInventoryAudit(org, suc.id, conteoBase.id, null, {}, tx);
      const antesStock = await getTheoreticalStock(org, suc.id, tx);

      const { operacion, panaderia } = await prenderAlmacenes(tx);

      const despues = await computeInventoryAudit(org, suc.id, conteoBase.id, null, {}, tx);
      const movido = antes.rows.find((r) => {
        const d = despues.rows.find((x) => x.itemType === r.itemType && x.itemId === r.itemId);
        return !d || !casi(d.theoreticalFinalQty, r.theoreticalFinalQty);
      });
      afirmar(
        movido === undefined,
        `prender almacenes le movio la Auditoria a ${movido?.name}`,
      );

      // Un conteo de la panaderia, levantado HOY, o sea el mas reciente de la sucursal.
      const dePanaderia = await tx.inventoryCount.create({
        data: {
          organizationId: org,
          sucursalId: suc.id,
          warehouseId: panaderia,
          date: new Date(`${hoy}T00:00:00.000Z`),
        },
        select: { id: true },
      });
      await tx.inventoryCountItem.create({
        data: {
          inventoryCountId: dePanaderia.id,
          productId: uno.productId,
          quantity: "100",
          unit: uno.product.baseUnit,
          unitCost: "10",
        },
      });

      // Antes esto se anclaba en el conteo de la panaderia y el resto del inventario se perdia.
      const despuesStock = await getTheoreticalStock(org, suc.id, tx);
      const perdido = [...antesStock.productQty.entries()].find(([id, qty]) => {
        if (id === uno.productId) return false; // ese si cambia: le entraron las 100 contadas
        return !casi(Number(despuesStock.productQty.get(id) ?? 0), Number(qty));
      });
      afirmar(
        perdido === undefined,
        `contar la panaderia le movio el inventario teorico a un producto (${perdido?.[0]})`,
      );
      afirmar(
        casi(
          Number(despuesStock.productQty.get(uno.productId) ?? 0),
          Number(antesStock.productQty.get(uno.productId) ?? 0) + 100,
        ),
        "el inventario teorico no sumo el conteo de la panaderia",
      );

      // Y cuadrar un conteo contra otro de distinto almacen se rechaza en vez de dar basura.
      let rechazo = false;
      try {
        await computeInventoryAudit(org, suc.id, conteoBase.id, dePanaderia.id, {}, tx);
      } catch {
        rechazo = true;
      }
      afirmar(rechazo, "se dejo auditar un conteo contra otro de un almacen distinto");

      // El operacion no se usa aqui, pero tiene que seguir existiendo para el candado de arriba.
      afirmar(operacion.length > 0, "no se creo el almacen por omision");
    });
  }

  // --- Y que no haya quedado nada ----------------------------------------------------------
  const sobrevivientes = await prisma.warehouse.count({ where: { id: { in: creados } } });
  afirmar(sobrevivientes === 0, `quedaron ${sobrevivientes} almacenes de prueba en la base`);
  const comprasDePrueba = await prisma.purchase.count({ where: { folio: { gte: 900000 } } });
  afirmar(comprasDePrueba === 0, `quedaron ${comprasDePrueba} compras de prueba en la base`);

  console.log(fallas.length === 0 ? `todo bien (${ok} afirmaciones)` : `${ok} bien, ${fallas.length} mal`);
  for (const f of fallas) console.log(` - ${f}`);
  if (fallas.length > 0) process.exitCode = 1;
}

main().finally(() => prisma.$disconnect());
