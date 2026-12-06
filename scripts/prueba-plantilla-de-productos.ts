/**
 * La plantilla de carga masiva de productos y su lector, cotejados uno contra el otro.
 *
 * Lo que de verdad se prueba aqui es que las columnas que se fueron agregando -el costo y el
 * IVA- se encuentren por su encabezado: los archivos que los clientes ya tienen llenos vienen
 * de plantillas anteriores que no las traen, y tienen que seguir cargando igual en vez de
 * tronar o de leer el proveedor como precio.
 *
 *   npx tsx scripts/prueba-plantilla-de-productos.ts
 */
import ExcelJS from "exceljs";
import { buildProductsTemplateWorkbook } from "@/lib/excel/export-products-template";
import { parseProductsWorkbook } from "@/lib/excel/import-products";

let mal = 0;

function esperado(etiqueta: string, obtenido: unknown, quiero: unknown) {
  const bien = String(obtenido) === String(quiero);
  if (!bien) mal++;
  console.error(bien ? "  ok " : "  MAL", etiqueta, "->", obtenido, bien ? "" : `(queria ${quiero})`);
}

/** Un archivo armado a mano, para simular plantillas viejas o rellenadas de otra forma. */
async function hoja(encabezados: string[], filas: unknown[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet("Productos");
  sheet.addRow(encabezados);
  for (const fila of filas) sheet.addRow(fila);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

const BASE = [
  "Nombre *",
  "Categoria",
  "Unidad base *",
  "Rendimiento %",
  "Presentacion: nombre",
  "Presentacion: contenido",
  "Stock objetivo",
  "Proveedor habitual",
];

async function main() {
  console.error("La plantilla que se descarga se puede volver a leer");
  {
    const { rows, errors } = await parseProductsWorkbook(
      await buildProductsTemplateWorkbook(["ABARROTES", "LIMPIEZA"], ["ABARROTERA DEL CENTRO"]),
    );
    esperado("sin errores", errors.length, 0);
    esperado("los dos ejemplos", rows.length, 2);
    esperado("el aceite va en tasa 0", rows[0]?.ivaRate, "0");
    esperado("el cloro va en 16", rows[1]?.ivaRate, "16");
    esperado("y su costo", rows[1]?.purchaseUnitCost, "38");
  }

  console.error("Un archivo de la plantilla anterior, sin columna de IVA, sigue cargando");
  {
    const { rows, errors } = await parseProductsWorkbook(
      await hoja(
        [...BASE, "Costo de compra"],
        [["JITOMATE", "VERDURA", "KG", 100, "", "", 20, "LA CENTRAL", 32]],
      ),
    );
    esperado("sin errores", errors.length, 0);
    esperado("el costo se lee", rows[0]?.purchaseUnitCost, "32");
    esperado("y el IVA queda sin tocar", rows[0]?.ivaRate, null);
  }

  console.error('Un encabezado "Costo de compra (sin IVA)" es costo, no IVA');
  {
    const { rows, errors } = await parseProductsWorkbook(
      await hoja(
        [...BASE, "Costo de compra (sin IVA)"],
        [["JITOMATE", "VERDURA", "KG", 100, "", "", 20, "LA CENTRAL", 32]],
      ),
    );
    esperado("sin errores", errors.length, 0);
    esperado("se lee como costo", rows[0]?.purchaseUnitCost, "32");
    esperado("y no como IVA", rows[0]?.ivaRate, null);
  }

  console.error("El IVA tecleado como porcentaje de Excel (0.16) se entiende como 16");
  {
    const { rows } = await parseProductsWorkbook(
      await hoja(
        [...BASE, "Costo de compra", "IVA %"],
        [
          ["CLORO", "LIMPIEZA", "LT", 100, "", "", 4, "LA CENTRAL", 38, 0.16],
          ["FABULOSO", "LIMPIEZA", "LT", 100, "", "", 4, "LA CENTRAL", 40, "16%"],
          ["JITOMATE", "VERDURA", "KG", 100, "", "", 20, "LA CENTRAL", 32, 0],
        ],
      ),
    );
    esperado("0.16", rows[0]?.ivaRate, "16");
    esperado("16%", rows[1]?.ivaRate, "16");
    // Un cero escrito a proposito si es una tasa: deja el producto en exento.
    esperado("0 escrito a proposito", rows[2]?.ivaRate, "0");
  }

  console.error("Un IVA que no es numero o se sale de rango se reporta con su fila");
  {
    const { errors } = await parseProductsWorkbook(
      await hoja(
        [...BASE, "IVA %"],
        [
          ["CLORO", "LIMPIEZA", "LT", 100, "", "", 4, "LA CENTRAL", "dieciseis"],
          ["PINOL", "LIMPIEZA", "LT", 100, "", "", 4, "LA CENTRAL", 160],
        ],
      ),
    );
    esperado("dos filas reportadas", errors.length, 2);
    esperado("la primera es la fila 2", errors[0]?.excelRow, 2);
    esperado("la segunda es la fila 3", errors[1]?.excelRow, 3);
  }

  console.error("Una fila donde lo UNICO que se lleno es el IVA no se ignora por vacia");
  {
    const { errors } = await parseProductsWorkbook(
      await hoja([...BASE, "IVA %"], [["", "", "", "", "", "", "", "", 16]]),
    );
    esperado("se reclama el nombre", errors[0]?.message, "Falta el nombre del producto.");
  }

  if (mal > 0) {
    console.error(`\n${mal} fallas`);
    process.exit(1);
  }
  console.error("\nTodo bien.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
