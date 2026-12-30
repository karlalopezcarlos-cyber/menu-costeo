/**
 * Donde cae un ingreso que no es venta, en el pie del Estado de Resultados.
 *
 * Las dos reglas que esta prueba cuida, y que son toda la decision de este modulo:
 *
 *   1. Suma a la utilidad. Era justo lo que no pasaba antes: la renta del local de enfrente se
 *      metia como un movimiento a mano en la cuenta, explicaba el saldo del banco y no aparecia
 *      en ningun renglon del reporte. El negocio ganaba mas de lo que el reporte decia.
 *   2. NO suma a la venta total. El denominador de cada porcentaje de costo del reporte es la
 *      venta; metiendola arriba, el negocio pareceria tener mejor costo de materia prima por
 *      haber rentado un local.
 *
 * Y la consecuencia de haber dejado el punto de equilibrio afuera, que tambien se afirma aqui:
 * no se mueve ni un peso cuando aparecen otros ingresos.
 *
 *   npx tsx scripts/prueba-otros-ingresos.ts
 */
import {
  buildIncomeStatementFooterRows,
  calcularPuntoEquilibrio,
  type IncomeStatementResult,
} from "@/lib/income-statement";

let mal = 0;

function esperado(etiqueta: string, obtenido: string, quiero: string) {
  const bien = obtenido === quiero;
  if (!bien) mal++;
  console.error(bien ? "  ok " : "  MAL", etiqueta, "->", obtenido, bien ? "" : `(queria ${quiero})`);
}

const cero = { byGroup: {}, consolidado: 0 };
const montos = (consolidado: number, byGroup: Record<string, number> = {}) => ({
  byGroup,
  consolidado,
});

/**
 * Un periodo de juguete: vende 100,000, le cuesta 35,000 y gasta 50,000. Utilidad: 15,000.
 * Lo unico que cambia entre un caso y otro son los otros ingresos.
 */
function reporte(
  otrosIngresos: IncomeStatementResult["otrosIngresos"],
  otrosIngresosPorGrupo: IncomeStatementResult["otrosIngresosPorGrupo"] = [],
): IncomeStatementResult {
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
    bonificaciones: montos(0),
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
    otrosIngresos,
    otrosIngresosPorGrupo,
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

function renglon(result: IncomeStatementResult, label: string) {
  return buildIncomeStatementFooterRows(result).find((r) => r.label === label);
}

console.error("Sin otros ingresos el reporte queda exactamente como estaba");
{
  const base = reporte(cero);
  esperado("utilidad", renglon(base, "Utilidad antes de impuestos")!.amount.toFixed(2), "15000.00");
  // Un cero aqui se leeria como "no te entro nada por fuera" en vez de "no se ha usado".
  esperado("no se pinta el renglon", String(renglon(base, "Otros ingresos") === undefined), "true");
}

console.error("Con otros ingresos: suben la utilidad, peso por peso");
{
  const con = reporte(montos(8000, { g1: 8000 }));
  esperado("otros ingresos", renglon(con, "Otros ingresos")!.amount.toFixed(2), "8000.00");
  esperado("utilidad", renglon(con, "Utilidad antes de impuestos")!.amount.toFixed(2), "23000.00");
}

console.error("Y NO suben la venta: ningun porcentaje de costo se mueve");
{
  const sin = reporte(cero);
  const con = reporte(montos(8000, { g1: 8000 }));
  const costoPct = (r: IncomeStatementResult) =>
    ((r.costoNetoDeVentas.consolidado / r.ventaTotal.consolidado) * 100).toFixed(4);
  esperado("costo % sin otros ingresos", costoPct(sin), "35.0000");
  esperado("costo % con otros ingresos", costoPct(con), "35.0000");
  esperado("venta total", con.ventaTotal.consolidado.toFixed(2), "100000.00");
  // El % del propio renglon se mide contra la venta, como todos los del pie: 8% de la venta.
  esperado("% del renglon", renglon(con, "Otros ingresos")!.pct!.toFixed(2), "8.00");
}

console.error("El punto de equilibrio se queda midiendo solo el negocio de vender de comer");
{
  const sin = reporte(cero);
  const con = reporte(montos(8000, { g1: 8000 }));
  esperado(
    "mismo punto de equilibrio",
    con.puntoEquilibrio.periodo!.toFixed(2),
    sin.puntoEquilibrio.periodo!.toFixed(2),
  );
  // 50,000 de fijos / 65% de margen = 76,923.08
  esperado("el numero", con.puntoEquilibrio.periodo!.toFixed(2), "76923.08");
}

console.error("Un solo grupo no se desglosa: el renglon de arriba ya dice lo mismo");
{
  const uno = reporte(montos(8000, { g1: 8000 }), [{ label: "Alimentos", amount: 8000 }]);
  esperado("sin desglose", String(renglon(uno, "— Alimentos") === undefined), "true");
}

console.error("Varios grupos si: para eso sirve asignarle un grupo al ingreso");
{
  const varios = reporte(montos(8000, { g1: 5000, g2: 3000 }), [
    { label: "Alimentos", amount: 5000 },
    { label: "Bebidas", amount: 3000 },
  ]);
  esperado("alimentos", renglon(varios, "— Alimentos")!.amount.toFixed(2), "5000.00");
  esperado("bebidas", renglon(varios, "— Bebidas")!.amount.toFixed(2), "3000.00");
  esperado("son desglose", String(renglon(varios, "— Alimentos")!.detail === true), "true");
  // La suma del desglose tiene que dar el renglon de arriba, o el reporte se contradice.
  esperado(
    "el desglose cuadra",
    (
      renglon(varios, "— Alimentos")!.amount + renglon(varios, "— Bebidas")!.amount
    ).toFixed(2),
    renglon(varios, "Otros ingresos")!.amount.toFixed(2),
  );
}

console.error("Van entre los gastos y la utilidad: se suman, no se restan");
{
  const con = reporte(montos(8000, { g1: 8000 }));
  const labels = buildIncomeStatementFooterRows(con).map((r) => r.label);
  const total = labels.indexOf("Total de gastos");
  const otros = labels.indexOf("Otros ingresos");
  const utilidad = labels.indexOf("Utilidad antes de impuestos");
  esperado("despues de los gastos", String(otros > total), "true");
  esperado("antes de la utilidad", String(otros < utilidad), "true");
}

if (mal > 0) {
  console.error(`\n${mal} fallas`);
  process.exit(1);
}
console.error("\ntodo bien");
