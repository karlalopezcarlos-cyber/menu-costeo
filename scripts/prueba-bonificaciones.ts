/**
 * La bonificacion del proveedor: que SUME inventario y que no se cuele a ningun otro lado.
 *
 * ESCRIBE, pero no deja nada: el bloque que toca la base corre dentro de una transaccion que se
 * revienta a proposito al final, y los ayudantes reciben el cliente de ESA transaccion, que es
 * la unica forma de que vean lo que acaban de escribir. Se corre a mano:
 *
 *   npx --no-install tsx --env-file=.env scripts/prueba-bonificaciones.ts
 *
 * Lo que se afirma, y por que cada una:
 *
 *  1. Entra al almacen y al total de la sucursal, cantidad por cantidad. Es lo unico que el
 *     documento promete, y es lo que pidio el cliente: "debe afectar inventario".
 *  2. NO MUEVE LA DEUDA CON EL PROVEEDOR. La cuenta por pagar se calcula sumando la tabla de
 *     compras por proveedor (ver lib/payments.ts), asi que la afirmacion util es que esa suma no
 *     se movio. Es la razon de ser de que la bonificacion sea una tabla aparte: un regalo que se
 *     vuelve deuda es el error que de verdad cuesta dinero.
 *  3. NO MUEVE EL COSTO DEL PRODUCTO. Si lo moviera, regalar mercancia abarataria el platillo y
 *     con el todos los reportes de costo, hacia atras y hacia adelante.
 *  4. Sale en el kardex como "Bonificacion", no como compra, y apunta a su propio folio.
 *  5. En la auditoria cae en SU columna y no en la de Compras, y el teorico la cuenta. Sin lo
 *     segundo, la mercancia regalada apareceria en el conteo final como un sobrante que nadie
 *     puede explicar; sin lo primero, la pantalla diria "Compras" de algo que nadie compro.
 *  6. El candado del almacen la ve: un almacen que solo tiene una bonificacion adentro no se
 *     puede apagar, igual que si tuviera una compra.
 *  7. En el Estado de Resultados es INFORMATIVA: el renglon aparece cuando hay y desaparece
 *     cuando no, y el costo de ventas sale identico con y sin ella. Esta es la afirmacion que
 *     protege la decision de fondo (ver IncomeStatementResult.bonificaciones).
 */
import { prisma } from "../lib/prisma";
import { computeInventarioAlCorte, loadKardexRows } from "../lib/kardex";
import { computeInventoryAudit } from "../lib/audit";
import { rowHasActivity } from "../lib/audit-filters";
import { puedeVaciarseElAlmacen } from "../lib/almacenes/candados";
import { getSucursalProductCosts } from "../lib/costing";
import {
  buildIncomeStatementRows,
  calcularPuntoEquilibrio,
  type IncomeStatementResult,
} from "../lib/income-statement";
import { formatBonificacionFolio } from "../lib/bonificaciones/folio";
import { todayDateInputValue, yesterdayAsUtcDate } from "../lib/date-inputs";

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
const saldoDe = (rows: { articuloId: string; saldo: number }[], id: string) =>
  rows.find((r) => r.articuloId === id)?.saldo ?? 0;

// --- 7. El Estado de Resultados, que es puro y no necesita base -------------------------------

const cero = { consolidado: 0, byGroup: {} as Record<string, number> };
const montos = (consolidado: number) => ({ consolidado, byGroup: {} as Record<string, number> });

/**
 * Un reporte de ejemplo donde lo unico que cambia es cuanto se bonifico. El costo de ventas se
 * deja FIJO a proposito en los dos casos: eso es justo lo que se esta afirmando, que meter una
 * bonificacion no le mueve un peso a ningun renglon de la cuenta.
 */
function reporte(bonificaciones: IncomeStatementResult["bonificaciones"]): IncomeStatementResult {
  const gastosFijos = 50000;
  return {
    groups: [],
    sucursalName: "LA MAR",
    organizationName: "Prueba",
    initialDateLabel: "01/11/2026",
    finalDateLabel: "30/11/2026",
    movimientosDesdeLabel: "02/11/2026",
    periodoLabel: "02/11/2026 - 30/11/2026",
    sinDiasEnPeriodo: false,
    periodoEnCurso: false,
    diasActivos: 30,
    ventasNetasPV: montos(100000),
    salidasAOtraSucursal: cero,
    utilidadVentasInternas: cero,
    ivaVentasInternas: cero,
    ventaTotal: montos(100000),
    inventarioInicial: montos(10000),
    entradasDesdeOtraSucursal: cero,
    compras: montos(35000),
    bonificaciones,
    notasDeCredito: montos(0),
    existencia: montos(45000),
    inventarioFinal: montos(10000),
    creditosAlCosto: cero,
    mermas: cero,
    gastosDeOperacion: montos(gastosFijos),
    gastosDeModulo: gastosFijos,
    comprasDeGasto: 0,
    salidasSinVenta: 0,
    gastosPorGrupo: {
      ADMINISTRACION: 0,
      OPERACION: 0,
      PERSONAL: 0,
      FINANCIEROS: 0,
      SIN_GRUPO: gastosFijos,
    },
    otrosIngresos: cero,
    otrosIngresosPorGrupo: [],
    creditosYMermas: cero,
    costoNetoDeVentas: montos(35000),
    ivaView: "sinIva",
    salesIvaRate: 16,
    costoDeVentas: montos(35000),
    costoPotencial: montos(34000),
    sinAlmacen: false,
    costoReconocido: montos(35000),
    variacion: montos(-1000),
    ventaPromedioDiaria: montos(100000 / 30),
    puntoEquilibrio: calcularPuntoEquilibrio({
      ventaTotal: 100000,
      costoReconocido: 35000,
      gastosFijos,
      gastosVariables: 0,
      diasActivos: 30,
    }),
    montoPagado: 0,
    saldoProveedores: 0,
  };
}

function probarElReporte() {
  const sin = buildIncomeStatementRows(reporte(cero));
  const con = buildIncomeStatementRows(reporte(montos(4200)));

  const ELRENGLON = "Bonificaciones del proveedor";
  afirmar(
    !sin.some((r) => r.label === ELRENGLON),
    "sin bonificaciones el reporte pinta el renglon en cero, que no informa nada",
  );
  afirmar(
    con.some((r) => r.label === ELRENGLON),
    "con bonificaciones el reporte no pinta el renglon, asi que la baja del costo no se explica",
  );

  // Lo que de verdad importa: ningun otro renglon cambio de monto.
  const montoDe = (filas: typeof sin, label: string) =>
    filas.find((r) => r.label === label)?.cells[0]?.amount;
  for (const label of ["Compras directas", "Inventario final", "Costo de ventas", "Variacion"]) {
    afirmar(
      montoDe(sin, label) === montoDe(con, label),
      `meter una bonificacion le movio "${label}": ${montoDe(sin, label)} -> ${montoDe(con, label)}`,
    );
  }
}

async function main() {
  const hoy = todayDateInputValue();

  // El bloque puro primero y con su propio corte: no necesita base de datos, asi que tiene que
  // poder decir que paso aunque la parte de la base no se pueda correr.
  probarElReporte();
  console.log(`Estado de resultados: ${ok} afirmaciones pasaron.`);

  // Se prueba donde hay compras capturadas: ahi hay productos con costo y proveedores de verdad.
  const porSucursal = await prisma.purchase.groupBy({
    by: ["sucursalId"],
    _count: { _all: true },
    orderBy: { _count: { id: "desc" } },
    take: 1,
  });
  if (porSucursal.length === 0) {
    console.log("No hay compras capturadas en ninguna sucursal; nada que probar contra la base.");
    return;
  }
  const suc = await prisma.sucursal.findUniqueOrThrow({
    where: { id: porSucursal[0].sucursalId },
    select: { id: true, name: true, organizationId: true },
  });
  const org = suc.organizationId;

  // Un producto que esa sucursal ya compra, con proveedor: es el caso real de una bonificacion.
  const comprado = await prisma.purchase.findFirstOrThrow({
    where: { sucursalId: suc.id, supplierId: { not: null } },
    orderBy: { purchaseDate: "desc" },
    select: {
      productId: true,
      supplierId: true,
      product: { select: { name: true, baseUnit: true } },
    },
  });
  const supplierId = comprado.supplierId!;

  console.log(`Probando en ${suc.name} con ${comprado.product.name}\n`);
  const marca = `ZZBONO-${Date.now()}`;

  await sinDejarRastro(async (tx) => {
    const almacen = await tx.warehouse.create({
      data: { organizationId: org, name: `${marca}-BODEGA` },
      select: { id: true },
    });
    await tx.warehouseSucursal.create({
      data: { warehouseId: almacen.id, sucursalId: suc.id },
    });

    const corte = (warehouseId?: string) =>
      computeInventarioAlCorte(org, suc.id, hoy, { warehouseId }, tx);

    const antesAlmacen = (await corte(almacen.id)).rows;
    const antesTodos = (await corte()).rows;
    const antesDeuda = await tx.purchase.aggregate({
      where: { sucursalId: suc.id, supplierId },
      _sum: { totalPrice: true },
    });
    const antesCosto = (await getSucursalProductCosts(suc.id, [comprado.productId], null, tx)).get(
      comprado.productId,
    );

    // Un conteo en cero en el almacen nuevo: es el punto de partida contra el que la auditoria
    // cuadra. Sin el, la auditoria no tiene de donde arrancar.
    //
    // Va fechado AYER y no hoy, y esto costo una vuelta: todo el motor de inventario da por
    // contado lo que paso el mismo dia del conteo --se arranca del dia siguiente-- asi que un
    // conteo de hoy deja fuera una bonificacion de hoy, y la prueba acusaba al codigo de no
    // verla cuando el que estaba mal era el ancla.
    const conteo = await tx.inventoryCount.create({
      data: {
        organizationId: org,
        sucursalId: suc.id,
        warehouseId: almacen.id,
        date: yesterdayAsUtcDate(),
        items: {
          create: [
            {
              productId: comprado.productId,
              quantity: "0",
              unit: comprado.product.baseUnit,
              unitCost: "0",
            },
          ],
        },
      },
      select: { id: true },
    });

    const siguiente = await tx.organization.update({
      where: { id: org },
      data: { nextBonificacionFolio: { increment: 1 } },
      select: { nextBonificacionFolio: true },
    });
    const folio = siguiente.nextBonificacionFolio - 1;
    await tx.bonificacion.create({
      data: {
        organizationId: org,
        sucursalId: suc.id,
        warehouseId: almacen.id,
        folio,
        productId: comprado.productId,
        date: new Date(`${hoy}T00:00:00.000Z`),
        presentationLabel: "9 piezas de regalo",
        presentationQty: "9",
        presentationUnit: comprado.product.baseUnit,
        totalPrice: "123.45",
        computedUnitCost: "13.716667",
        supplierId,
        invoiceFolio: formatBonificacionFolio(folio),
        comment: "prueba de bonificacion",
      },
    });

    const despuesAlmacen = (await corte(almacen.id)).rows;
    const despuesTodos = (await corte()).rows;

    // --- 1. Entra al almacen y al total de la sucursal ---
    afirmar(
      casi(saldoDe(despuesAlmacen, comprado.productId), 9),
      `al almacen no le entraron las 9 de ${comprado.product.name}: ` +
        `${saldoDe(antesAlmacen, comprado.productId)} -> ${saldoDe(despuesAlmacen, comprado.productId)}`,
    );
    afirmar(
      casi(saldoDe(despuesTodos, comprado.productId), saldoDe(antesTodos, comprado.productId) + 9),
      `el total de la sucursal no subio las 9: ` +
        `${saldoDe(antesTodos, comprado.productId)} -> ${saldoDe(despuesTodos, comprado.productId)}`,
    );

    // --- 2. No mueve la deuda con el proveedor ---
    const despuesDeuda = await tx.purchase.aggregate({
      where: { sucursalId: suc.id, supplierId },
      _sum: { totalPrice: true },
    });
    afirmar(
      Number(antesDeuda._sum.totalPrice ?? 0) === Number(despuesDeuda._sum.totalPrice ?? 0),
      `la bonificacion se metio a las compras del proveedor: ` +
        `${antesDeuda._sum.totalPrice} -> ${despuesDeuda._sum.totalPrice}`,
    );
    // --- 3. No mueve el costo del producto ---
    const despuesCosto = (await getSucursalProductCosts(suc.id, [comprado.productId], null, tx)).get(
      comprado.productId,
    );
    afirmar(
      String(antesCosto ?? "") === String(despuesCosto ?? ""),
      `la bonificacion le movio el costo al producto: ${antesCosto} -> ${despuesCosto}`,
    );

    // --- 4. Sale en el kardex como bonificacion ---
    const filas = await loadKardexRows(
      org,
      suc.id,
      { articuloId: comprado.productId, dateFrom: hoy, dateTo: hoy, warehouseId: almacen.id },
      tx,
    );
    const fila = filas.find((f) => f.type === "bonificacion");
    afirmar(!!fila, "la bonificacion no salio en el kardex");
    afirmar(casi(fila?.qtyDelta ?? 0, 9), `el kardex dice ${fila?.qtyDelta} en vez de +9`);
    afirmar(
      fila?.typeLabel === "Bonificacion",
      `el kardex la etiqueta "${fila?.typeLabel}" en vez de Bonificacion`,
    );
    afirmar(
      fila?.href === `/bonificaciones/${folio}`,
      `el kardex la liga a "${fila?.href}" en vez de a su folio`,
    );
    afirmar(
      !filas.some((f) => f.type === "compra" && f.reference === formatBonificacionFolio(folio)),
      "la bonificacion tambien salio como compra en el kardex",
    );

    // --- 5. En la auditoria: su columna, no la de compras, y dentro del teorico ---
    const auditoria = await computeInventoryAudit(
      org,
      suc.id,
      conteo.id,
      null,
      { includePreviousVariance: false },
      tx,
    );
    const renglon = auditoria.rows.find((r) => r.itemId === comprado.productId);
    afirmar(!!renglon, "el producto bonificado no sale en la auditoria");
    afirmar(
      casi(renglon?.bonificacionesQty ?? 0, 9),
      `la auditoria cuenta ${renglon?.bonificacionesQty} bonificadas en vez de 9`,
    );
    afirmar(
      casi(renglon?.purchasesQty ?? -1, 0),
      `la auditoria metio la bonificacion en la columna de Compras: ${renglon?.purchasesQty}`,
    );
    afirmar(
      casi(renglon?.theoreticalFinalQty ?? 0, 9),
      `el teorico de la auditoria dice ${renglon?.theoreticalFinalQty} en vez de 9: la mercancia ` +
        `regalada va a aparecer como sobrante en el proximo conteo`,
    );
    afirmar(
      !!renglon && rowHasActivity(renglon),
      "un producto cuyo unico movimiento fue una bonificacion se lee como que no se movio",
    );

    // --- 6. El candado del almacen la ve ---
    const candado = await puedeVaciarseElAlmacen(org, almacen.id, [suc.id], tx);
    afirmar(
      !!candado.error,
      "se puede apagar un almacen que tiene una bonificacion adentro: esa mercancia dejaria de sumar",
    );
    afirmar(
      (candado.error ?? "").includes(comprado.product.name),
      `el candado no nombra lo que estorba: "${candado.error}"`,
    );
  });

  console.log(`${ok} afirmaciones pasaron.`);
  if (fallas.length > 0) {
    console.log(`\n${fallas.length} FALLARON:`);
    for (const f of fallas) console.log(`  - ${f}`);
    process.exitCode = 1;
  } else {
    console.log("Todo bien.");
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
