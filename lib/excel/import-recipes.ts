import ExcelJS from "exceljs";
import Decimal from "decimal.js";
import { UNITS, UNIT_LABELS, type UnitValue } from "@/lib/units";

/**
 * Lee la plantilla de carga masiva de recetas.
 *
 * No toca la base: convierte el archivo en filas limpias o en errores con el numero de fila que
 * el usuario ve en Excel. Quien llama decide si guarda.
 *
 * Las columnas se buscan por encabezado y no por posicion. Cuesta veinte lineas mas y evita el
 * modo de falla que de verdad duele: alguien inserta una columna en medio, el archivo sigue
 * cargando, y el precio de venta entra como rendimiento sin que nada truene.
 */

export type ParsedRecipeRow = {
  /** Fila del Excel tal como la ve el usuario, para poder senalarle donde esta el error. */
  excelRow: number;
  name: string;
  categoryName: string | null;
  /** Ya resuelto: 1 cuando es platillo y la celda venia vacia. */
  yieldQty: string;
  yieldUnit: UnitValue;
  isMenuItem: boolean;
  /** Null en una subreceta, que no se vende. */
  sellingPrice: string | null;
};

export type RowError = { excelRow: number; message: string };

export type ParseRecipesResult = {
  rows: ParsedRecipeRow[];
  errors: RowError[];
};

/** Acepta tanto la etiqueta visible (PZA, LT) como el nombre interno (PIECE, L). */
const UNIT_BY_INPUT = new Map<string, UnitValue>();
for (const unit of UNITS) {
  UNIT_BY_INPUT.set(unit.toUpperCase(), unit);
  UNIT_BY_INPUT.set(UNIT_LABELS[unit].toUpperCase(), unit);
}

/** Lo que cuenta como "si" y como "no", con y sin acento, porque se teclea a mano. */
const SI = new Set(["SI", "SÍ", "S", "YES", "Y", "TRUE", "1", "PLU", "X"]);
const NO = new Set(["NO", "N", "FALSE", "0", "SUBRECETA", "SUB"]);

function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") {
    if ("richText" in value && Array.isArray(value.richText)) {
      return value.richText.map((part) => part.text).join("").trim();
    }
    if ("text" in value && typeof value.text === "string") return value.text.trim();
    if ("result" in value) return String(value.result ?? "").trim();
    return "";
  }
  if (typeof value === "boolean") return value ? "SI" : "NO";
  return String(value).trim();
}

function parseNumber(raw: string): Decimal | null {
  if (!raw) return null;
  // Tolera "1,250.50" y "$146.55" porque es lo que sale de copiar y pegar de otro archivo.
  const limpio = raw.replace(/[$\s]/g, "").replace(/,/g, "");
  try {
    const n = new Decimal(limpio);
    return n.isFinite() ? n : null;
  } catch {
    return null;
  }
}

/**
 * En que columna viene algo, buscandolo por su encabezado.
 *
 * `peroNo` existe por un choque concreto: "Precio de venta sin IVA" contiene "VENTA" y
 * "Platillo vendible" contiene "VEND". Sin excluir, quien busca uno encuentra el otro.
 */
function columnaPorEncabezado(sheet: ExcelJS.Worksheet, trae: string, peroNo?: string): number | null {
  let encontrada: number | null = null;
  sheet.getRow(1).eachCell((cell, col) => {
    if (encontrada !== null) return;
    const texto = cellText(cell.value).toUpperCase();
    if (!texto.includes(trae)) return;
    if (peroNo && texto.includes(peroNo)) return;
    encontrada = col;
  });
  return encontrada;
}

export async function parseRecipesWorkbook(buffer: Buffer): Promise<ParseRecipesResult> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
  } catch {
    return {
      rows: [],
      errors: [
        {
          excelRow: 0,
          message: "No se pudo leer el archivo. Debe ser un Excel (.xlsx) guardado desde la plantilla.",
        },
      ],
    };
  }

  const sheet = workbook.getWorksheet("Recetas") ?? workbook.worksheets[0];
  if (!sheet) {
    return { rows: [], errors: [{ excelRow: 0, message: "El archivo no tiene ninguna hoja con datos." }] };
  }

  const colNombre = columnaPorEncabezado(sheet, "NOMBRE") ?? 1;
  const colCategoria = columnaPorEncabezado(sheet, "CATEGORIA") ?? columnaPorEncabezado(sheet, "CATEGORÍA");
  const colRendimiento = columnaPorEncabezado(sheet, "RENDIMIENTO");
  const colUnidad = columnaPorEncabezado(sheet, "UNIDAD");
  const colVendible = columnaPorEncabezado(sheet, "VENDIBLE") ?? columnaPorEncabezado(sheet, "PLATILLO");
  const colPrecio = columnaPorEncabezado(sheet, "PRECIO");

  if (!colVendible) {
    return {
      rows: [],
      errors: [
        {
          excelRow: 0,
          message:
            'Al archivo le falta la columna "Platillo vendible". Descarga la plantilla otra vez y vacia ahi tus datos.',
        },
      ],
    };
  }

  const rows: ParsedRecipeRow[] = [];
  const errors: RowError[] = [];
  const nombresVistos = new Map<string, number>();

  const leer = (row: ExcelJS.Row, col: number | null): string =>
    col ? cellText(row.getCell(col).value) : "";

  sheet.eachRow((row, excelRow) => {
    if (excelRow === 1) return; // encabezados

    const name = leer(row, colNombre);
    const categoriaRaw = leer(row, colCategoria);
    const rendimientoRaw = leer(row, colRendimiento);
    const unidadRaw = leer(row, colUnidad);
    const vendibleRaw = leer(row, colVendible);
    const precioRaw = leer(row, colPrecio);

    // Las filas completamente vacias se ignoran: son las que quedan al borrar los ejemplos.
    if (!name && !categoriaRaw && !rendimientoRaw && !unidadRaw && !vendibleRaw && !precioRaw) return;

    const push = (message: string) => errors.push({ excelRow, message });

    if (!name) {
      push("Falta el nombre de la receta.");
      return;
    }

    const clave = name.toUpperCase();
    const anterior = nombresVistos.get(clave);
    if (anterior) {
      push(`"${name}" esta repetido en el archivo (ya venia en la fila ${anterior}).`);
      return;
    }
    nombresVistos.set(clave, excelRow);

    const vendible = vendibleRaw.toUpperCase();
    let isMenuItem: boolean;
    if (SI.has(vendible)) isMenuItem = true;
    else if (NO.has(vendible)) isMenuItem = false;
    else {
      push(
        vendibleRaw
          ? `"Platillo vendible" dice "${vendibleRaw}" y solo entiende Si o No.`
          : 'Falta decir si es platillo vendible. Escribe Si (se vende, queda como PLU) o No (es subreceta).',
      );
      return;
    }

    // El rendimiento de un platillo es 1 PZA salvo que se capture otro: un platillo que se
    // vende rinde una pieza, y asi el costo del platillo y el costo por unidad coinciden. En
    // una subreceta no se puede inventar: un 1 PZA de mentiras descuadra el costo por unidad
    // de todo lo que la use, y eso no se nota hasta que alguien revisa el costo de un platillo
    // que no cuadra.
    let yieldQty = new Decimal(1);
    if (rendimientoRaw) {
      const parsed = parseNumber(rendimientoRaw);
      if (!parsed) {
        push(`Rendimiento "${rendimientoRaw}" no es un numero.`);
        return;
      }
      if (parsed.lte(0)) {
        push("El rendimiento debe ser mayor a cero.");
        return;
      }
      yieldQty = parsed;
    } else if (!isMenuItem) {
      push(
        `"${name}" es subreceta y le falta el rendimiento. Captura cuanto sale de la receta completa (ej. 2 con unidad LT).`,
      );
      return;
    }

    let yieldUnit: UnitValue = "PIECE";
    if (unidadRaw) {
      const encontrada = UNIT_BY_INPUT.get(unidadRaw.toUpperCase());
      if (!encontrada) {
        push(
          `Unidad "${unidadRaw}" no valida. Usa una de: ${UNITS.map((u) => UNIT_LABELS[u]).join(", ")}.`,
        );
        return;
      }
      yieldUnit = encontrada;
    } else if (rendimientoRaw) {
      // Con rendimiento capturado y sin unidad no se adivina: 200 de SALSA VERDE puede ser 200
      // gramos o 200 mililitros, y de eso depende todo su costo.
      push(`Capturaste rendimiento ${rendimientoRaw} pero falta la unidad (${UNITS.map((u) => UNIT_LABELS[u]).join(", ")}).`);
      return;
    }

    let sellingPrice: string | null = null;
    if (precioRaw) {
      const parsed = parseNumber(precioRaw);
      if (!parsed) {
        push(`Precio de venta "${precioRaw}" no es un numero.`);
        return;
      }
      if (parsed.lt(0)) {
        push("El precio de venta no puede ser negativo.");
        return;
      }
      if (!isMenuItem) {
        push(
          `"${name}" es subreceta y trae precio de venta. Una subreceta no se vende: quitale el precio, o ponle Si en "Platillo vendible".`,
        );
        return;
      }
      sellingPrice = parsed.toDecimalPlaces(2).toString();
    } else if (isMenuItem) {
      push(
        `"${name}" es platillo vendible y le falta el precio de venta sin IVA. Sin precio no hay costo porcentual ni Ingenieria de menu.`,
      );
      return;
    }

    rows.push({
      excelRow,
      name,
      categoryName: categoriaRaw || null,
      yieldQty: yieldQty.toString(),
      yieldUnit,
      isMenuItem,
      sellingPrice,
    });
  });

  if (rows.length === 0 && errors.length === 0) {
    errors.push({ excelRow: 0, message: "El archivo no tiene ninguna fila con datos." });
  }

  return { rows, errors };
}
