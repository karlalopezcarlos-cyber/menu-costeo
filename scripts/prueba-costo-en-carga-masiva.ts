/**
 * El costo que trae la plantilla de productos.
 *
 * Dos cosas que no se ven si se rompen, y por eso se prueban:
 *
 * 1. Que el costo de la plantilla y el de una compra al MISMO precio den el mismo numero. Si no,
 *    un producto con merma costea mas barato recien cargado que despues de su primera compra, y
 *    el dia que alguien compre, el costo de la receta se mueve solo sin que nadie haya cambiado
 *    un precio. Es la clase de diferencia que nadie atribuye a la carga masiva.
 *
 * 2. Que un archivo de la plantilla ANTERIOR (sin la columna de costo) siga cargando igual.
 *    Karla tiene catalogos ya capturados en ese formato.
 */
import ExcelJS from "exceljs";
import Decimal from "decimal.js";
import { parseProductsWorkbook } from "@/lib/excel/import-products";
import { buildProductsTemplateWorkbook } from "@/lib/excel/export-products-template";
import { applyYieldFactor } from "@/lib/units";

let mal = 0;

function esperado(etiqueta: string, obtenido: unknown, quiero: unknown) {
  const bien = String(obtenido) === String(quiero);
  console.error(bien ? "  ok " : "  MAL", etiqueta, "->", obtenido, bien ? "" : `(queria ${quiero})`);
  if (!bien) mal++;
}

const ENCABEZADOS_VIEJOS = [
  "Nombre *", "Categoria", "Unidad base *", "Rendimiento %",
  "Presentacion: nombre", "Presentacion: contenido", "Stock objetivo", "Proveedor habitual",
];

async function hoja(encabezados: string[], filas: unknown[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const sh = wb.addWorksheet("Productos");
  sh.addRow(encabezados);
  for (const f of filas) sh.addRow(f);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

(async () => {
  console.error("=== La plantilla que generamos se vuelve a leer con su costo ===");
  const plantilla = await buildProductsTemplateWorkbook(["ABARROTES"], ["ABARROTERA DEL CENTRO"]);
  const leida = await parseProductsWorkbook(plantilla);
  esperado("sin errores          ", leida.errors.length, 0);
  esperado("dos ejemplos         ", leida.rows.length, 2);
  esperado("costo del aceite     ", leida.rows[0]?.purchaseUnitCost, "385");
  esperado("costo del camaron    ", leida.rows[1]?.purchaseUnitCost, "320");

  console.error("\n=== Un archivo de la plantilla VIEJA sigue cargando ===");
  const viejo = await parseProductsWorkbook(
    await hoja(ENCABEZADOS_VIEJOS, [["JITOMATE", "VERDURAS", "KG", 100, "", "", 10, "LA CENTRAL"]]),
  );
  esperado("sin errores          ", viejo.errors.length, 0);
  esperado("se leyo el producto  ", viejo.rows[0]?.name, "JITOMATE");
  esperado("costo vacio, no cero ", viejo.rows[0]?.purchaseUnitCost, "null");
  esperado("no se corrio el prov.", viejo.rows[0]?.supplierName, "LA CENTRAL");

  console.error("\n=== Que acepta y que rechaza la celda de costo ===");
  const nuevos = [...ENCABEZADOS_VIEJOS, "Costo de compra"];
  const caso = async (valor: unknown) =>
    parseProductsWorkbook(await hoja(nuevos, [["X", "", "KG", 100, "", "", "", "", valor]]));

  esperado("numero normal        ", (await caso(320)).rows[0]?.purchaseUnitCost, "320");
  esperado("pegado como $1,234.50", (await caso("$1,234.50")).rows[0]?.purchaseUnitCost, "1234.5");
  // Un cero es un dato que falta, no un precio: guardarlo dejaria recetas costeando en $0.
  esperado("cero = sin costo     ", (await caso(0)).rows[0]?.purchaseUnitCost, "null");
  esperado("texto -> error       ", (await caso("como 300")).errors.length, 1);
  esperado("negativo -> error    ", (await caso(-5)).errors.length, 1);

  console.error("\n=== El punto del archivo: plantilla y compra deben coincidir ===");
  // CILANTRO a $100/kg con 80% de rendimiento. Una compra guarda computedUnitCost ya ajustado.
  const comoLaCompra = applyYieldFactor(new Decimal(100), 80).toDecimalPlaces(6).toString();
  const r = await caso(100);
  const filaConMerma = await parseProductsWorkbook(
    await hoja(nuevos, [["CILANTRO", "", "KG", 80, "", "", "", "", 100]]),
  );
  const comoLaPlantilla = applyYieldFactor(
    filaConMerma.rows[0].purchaseUnitCost!,
    filaConMerma.rows[0].yieldPercentage,
  ).toDecimalPlaces(6).toString();
  esperado("compra: $100 al 80%  ", comoLaCompra, "125");
  esperado("plantilla: lo mismo  ", comoLaPlantilla, comoLaCompra);
  esperado("sin merma no cambia  ", r.rows[0]?.purchaseUnitCost, "100");

  console.error(mal === 0 ? "\nTodo bien." : `\n${mal} mal.`);
  process.exit(mal === 0 ? 0 : 1);
})();
