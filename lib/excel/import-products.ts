import ExcelJS from "exceljs";
import Decimal from "decimal.js";
import { UNITS, UNIT_LABELS, type UnitValue } from "@/lib/units";

export type ParsedProductRow = {
  /** Fila del Excel tal como la ve el usuario, para poder senalarle donde esta el error. */
  excelRow: number;
  name: string;
  categoryName: string | null;
  baseUnit: UnitValue;
  yieldPercentage: string;
  presentationUnitLabel: string | null;
  presentationUnitQty: string | null;
  targetStock: string;
  supplierName: string | null;
  /**
   * Precio de compra tal como lo paga el negocio (bruto, sin IVA y sin descontar merma), o
   * null si la celda venia vacia. Quien guarda es el que le aplica el rendimiento, igual que
   * hace una compra: aqui no se ajusta nada para que el numero siga siendo el que se capturo.
   */
  purchaseUnitCost: string | null;
  /**
   * IVA del producto en por ciento (16, no 0.16), o null si la celda venia vacia. Null es "no
   * lo estoy tocando", igual que el costo: un producto que ya tenia 16 no se va a cero porque
   * alguien subio un archivo sin esa columna.
   */
  ivaRate: string | null;
};

export type RowError = { excelRow: number; message: string };

export type ParseResult = {
  rows: ParsedProductRow[];
  errors: RowError[];
};

/** Acepta tanto la etiqueta visible (PZA, LT) como el nombre interno (PIECE, L). */
const UNIT_BY_INPUT = new Map<string, UnitValue>();
for (const unit of UNITS) {
  UNIT_BY_INPUT.set(unit.toUpperCase(), unit);
  UNIT_BY_INPUT.set(UNIT_LABELS[unit].toUpperCase(), unit);
}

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
  return String(value).trim();
}

function parseNumber(raw: string): Decimal | null {
  if (!raw) return null;
  // Tolera "1,829.50", "85 %" y "$320.00" porque es lo que sale de copiar y pegar de otro archivo.
  const limpio = raw.replace(/[%$\s]/g, "").replace(/,/g, "");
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
 * Las columnas que se fueron agregando despues (costo, IVA) se buscan asi y no por posicion
 * fija, que es como se leen las primeras, por una razon concreta: los archivos que ya estan
 * llenos con una plantilla anterior no las traen. Asi siguen cargando igual, nada mas sin ese
 * dato, en vez de tronar o de leer el proveedor como precio.
 */
function columnaPorEncabezado(
  sheet: ExcelJS.Worksheet,
  trae: string,
  pero_no?: string,
): number | null {
  let encontrada: number | null = null;
  sheet.getRow(1).eachCell((cell, col) => {
    if (encontrada !== null) return;
    const texto = cellText(cell.value).toUpperCase();
    if (!texto.includes(trae)) return;
    // "Costo de compra (sin IVA)" es una columna de costo, no de IVA: quien busca IVA la salta.
    if (pero_no && texto.includes(pero_no)) return;
    encontrada = col;
  });
  return encontrada;
}

/**
 * Lee la plantilla de productos y valida fila por fila.
 *
 * No toca la base de datos: solo convierte el archivo en filas limpias o en errores con el
 * numero de fila. Quien llama decide si guarda o no. Las filas completamente vacias se ignoran
 * (son las que quedan al borrar los ejemplos).
 */
export async function parseProductsWorkbook(buffer: Buffer): Promise<ParseResult> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
  } catch {
    return { rows: [], errors: [{ excelRow: 0, message: "No se pudo leer el archivo. Debe ser un Excel (.xlsx) guardado desde la plantilla." }] };
  }

  const sheet = workbook.getWorksheet("Productos") ?? workbook.worksheets[0];
  if (!sheet) {
    return { rows: [], errors: [{ excelRow: 0, message: "El archivo no tiene ninguna hoja con datos." }] };
  }

  const colCosto = columnaPorEncabezado(sheet, "COSTO");
  const colIva = columnaPorEncabezado(sheet, "IVA", "COSTO");

  const rows: ParsedProductRow[] = [];
  const errors: RowError[] = [];
  const nombresVistos = new Map<string, number>();

  sheet.eachRow((row, excelRow) => {
    if (excelRow === 1) return; // encabezados

    const name = cellText(row.getCell(1).value);
    const categoryRaw = cellText(row.getCell(2).value);
    const unitRaw = cellText(row.getCell(3).value);
    const yieldRaw = cellText(row.getCell(4).value);
    const presLabelRaw = cellText(row.getCell(5).value);
    const presQtyRaw = cellText(row.getCell(6).value);
    const targetRaw = cellText(row.getCell(7).value);
    const supplierRaw = cellText(row.getCell(8).value);
    const costRaw = colCosto ? cellText(row.getCell(colCosto).value) : "";
    const ivaRaw = colIva ? cellText(row.getCell(colIva).value) : "";

    const vacia =
      !name && !categoryRaw && !unitRaw && !yieldRaw && !presLabelRaw && !presQtyRaw && !targetRaw &&
      !supplierRaw && !costRaw && !ivaRaw;
    if (vacia) return;

    const push = (message: string) => errors.push({ excelRow, message });

    if (!name) {
      push("Falta el nombre del producto.");
      return;
    }

    const clave = name.toUpperCase();
    const anterior = nombresVistos.get(clave);
    if (anterior) {
      push(`"${name}" esta repetido en el archivo (ya venia en la fila ${anterior}).`);
      return;
    }
    nombresVistos.set(clave, excelRow);

    const baseUnit = UNIT_BY_INPUT.get(unitRaw.toUpperCase());
    if (!baseUnit) {
      push(
        unitRaw
          ? `Unidad base "${unitRaw}" no valida. Usa una de: ${UNITS.map((u) => UNIT_LABELS[u]).join(", ")}.`
          : "Falta la unidad base.",
      );
      return;
    }

    let yieldPercentage = new Decimal(100);
    if (yieldRaw) {
      const parsed = parseNumber(yieldRaw);
      if (!parsed) {
        push(`Rendimiento "${yieldRaw}" no es un numero.`);
        return;
      }
      // Tolera que capturen 0.85 en vez de 85.
      yieldPercentage = parsed.gt(0) && parsed.lte(1) ? parsed.times(100) : parsed;
      if (yieldPercentage.lte(0) || yieldPercentage.gt(100)) {
        push("El rendimiento debe ser mayor a 0 y hasta 100.");
        return;
      }
    }

    let presentationUnitLabel: string | null = null;
    let presentationUnitQty: string | null = null;
    if (presLabelRaw || presQtyRaw) {
      if (!presLabelRaw) {
        push("Capturaste el contenido de la presentacion pero falta su nombre (ej. Botella).");
        return;
      }
      const qty = parseNumber(presQtyRaw);
      if (!qty || qty.lte(0)) {
        push(`Falta el contenido de la presentacion "${presLabelRaw}", o no es mayor a cero.`);
        return;
      }
      presentationUnitLabel = presLabelRaw;
      presentationUnitQty = qty.toString();
    }

    let targetStock = new Decimal(0);
    if (targetRaw) {
      const parsed = parseNumber(targetRaw);
      if (!parsed || parsed.lt(0)) {
        push(`Stock objetivo "${targetRaw}" no es un numero valido.`);
        return;
      }
      targetStock = parsed;
    }

    // Un 0 no es un costo, es un dato que falta: se trata igual que la celda vacia para no
    // dejar el catalogo con un precio de cero, que costearia recetas en cero sin que se note.
    let purchaseUnitCost: string | null = null;
    if (costRaw) {
      const parsed = parseNumber(costRaw);
      if (!parsed) {
        push(`Costo de compra "${costRaw}" no es un numero.`);
        return;
      }
      if (parsed.lt(0)) {
        push("El costo de compra no puede ser negativo.");
        return;
      }
      if (parsed.gt(0)) purchaseUnitCost = parsed.toString();
    }

    // Vacio es "no lo estoy tocando"; un 0 escrito a proposito si es una tasa y se guarda.
    let ivaRate: string | null = null;
    if (ivaRaw) {
      const parsed = parseNumber(ivaRaw);
      if (!parsed) {
        push(`IVA "${ivaRaw}" no es un numero. Escribe 0, 8 o 16.`);
        return;
      }
      // Tolera que venga como porcentaje de Excel (0.16) en vez de como 16.
      const puntos = parsed.gt(0) && parsed.lte(1) ? parsed.times(100) : parsed;
      if (puntos.lt(0) || puntos.gt(100)) {
        push("El IVA debe ser un porcentaje entre 0 y 100.");
        return;
      }
      ivaRate = puntos.toString();
    }

    rows.push({
      excelRow,
      name,
      categoryName: categoryRaw || null,
      baseUnit,
      yieldPercentage: yieldPercentage.toString(),
      presentationUnitLabel,
      presentationUnitQty,
      targetStock: targetStock.toString(),
      supplierName: supplierRaw || null,
      purchaseUnitCost,
      ivaRate,
    });
  });

  if (rows.length === 0 && errors.length === 0) {
    errors.push({ excelRow: 0, message: "El archivo no tiene ninguna fila con datos." });
  }

  return { rows, errors };
}
