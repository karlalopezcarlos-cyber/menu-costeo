import Decimal from "decimal.js";
import { prisma } from "@/lib/prisma";
import { exigirDiaSinDeposito, exigirDiasSinDeposito } from "@/lib/cuentas/deposito";
import { exigirPeriodoAbierto, revisarPeriodoAbierto } from "@/lib/cierres";
import { normalize } from "@/lib/normalize";
import { almacenDeLaVenta } from "@/lib/almacenes/captura";

export function parseNumericLoose(raw: string): Decimal | null {
  const cleaned = raw.replace(/[^0-9.,-]/g, "").replace(/,/g, "");
  if (!cleaned) return null;
  try {
    return new Decimal(cleaned);
  } catch {
    return null;
  }
}

/**
 * Parsea una fecha de forma tolerante: ISO (yyyy-mm-dd, incluye lo que produce cellToString
 * para celdas de tipo fecha de Excel), dd/mm/yyyy (formato usual en MX) y numero de serie de
 * Excel (dias desde 1899-12-30), por si la celda llega como texto plano en vez de fecha real.
 */
export function parseDateLoose(raw: string): Date | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
    if (!Number.isNaN(date.getTime())) return date;
  }

  const slashMatch = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (slashMatch) {
    const [, d, m, y] = slashMatch;
    const day = Number(d);
    const month = Number(m);
    const year = Number(y);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const date = new Date(Date.UTC(year, month - 1, day));
      if (!Number.isNaN(date.getTime())) return date;
    }
  }

  if (/^\d+$/.test(trimmed)) {
    const serial = Number(trimmed);
    if (serial > 20000 && serial < 80000) {
      const epochMs = Date.UTC(1899, 11, 30);
      const date = new Date(epochMs + serial * 86400000);
      if (!Number.isNaN(date.getTime())) return date;
    }
  }

  return null;
}

/**
 * Aplica el mapeo de columnas a las filas crudas de un ImportBatch: crea los ImportRow
 * (MATCHED/PENDING/IGNORED/ERROR) y hace upsert de DailySale para las filas ya reconocidas
 * via DishAlias. Logica de negocio pura (sin auth) para poder reutilizarla desde el server
 * action y desde pruebas/scripts.
 */
export async function processBatchRows(
  organizationId: string,
  sucursalId: string,
  batchId: string,
  headers: string[],
  rawRows: string[][],
  mapping: {
    /** La columna con la fecha. Se ignora cuando viene `fechaFija`. */
    dateHeader?: string | null;
    /**
     * El dia al que pertenece TODO el archivo, para los reportes de un solo dia que no repiten
     * la fecha en cada renglon. Sin esto habia que abrirlos y escribirla a mano en cada fila.
     */
    fechaFija?: Date | null;
    nameHeader: string;
    qtyHeader: string;
    priceHeader: string;
  },
): Promise<{ rowsMatched: number; rowsPending: number; error?: string }> {
  const fechaFija = mapping.fechaFija ?? null;
  const dateIdx = fechaFija ? -1 : headers.indexOf(mapping.dateHeader ?? "");
  const nameIdx = headers.indexOf(mapping.nameHeader);
  const qtyIdx = headers.indexOf(mapping.qtyHeader);
  const priceIdx = headers.indexOf(mapping.priceHeader);

  if (!fechaFija && dateIdx === -1) {
    throw new Error("Selecciona la columna de fecha, o dinos de que dia es todo el archivo.");
  }
  if (nameIdx === -1 || qtyIdx === -1 || priceIdx === -1) {
    throw new Error("Selecciona las columnas de platillo, cantidad y precio.");
  }

  // Los dias que trae el archivo se revisan antes de escribir el primer renglon: una carga que
  // toca un dia ya depositado no entra, y no entra completa.
  const fechasDelArchivo = fechaFija
    ? [fechaFija]
    : rawRows
        .map((fila) => parseDateLoose(fila[dateIdx] ?? ""))
        .filter((f): f is Date => f !== null);
  await exigirDiasSinDeposito(prisma, { organizationId, sucursalId, fechas: fechasDelArchivo });
  // Un archivo de ventas trae muchos dias: si uno solo cae en lo cerrado, no entra ninguno.
  // Se devuelve en vez de aventarse para que la pantalla de mapeo lo pinte: cargar un archivo
  // que pisa un periodo cerrado es un caso normal, no una falla.
  const cerrado = await revisarPeriodoAbierto(sucursalId, fechasDelArchivo, "El archivo de ventas");
  if (cerrado) return { rowsMatched: 0, rowsPending: 0, error: cerrado };

  let rowsMatched = 0;
  let rowsPending = 0;

  for (const rawRow of rawRows) {
    const rawName = (rawRow[nameIdx] ?? "").trim();
    const date = fechaFija ?? parseDateLoose(rawRow[dateIdx] ?? "");
    const qty = parseNumericLoose(rawRow[qtyIdx] ?? "");
    const price = parseNumericLoose(rawRow[priceIdx] ?? "");

    if (!rawName || !date || !qty || !price) {
      await prisma.importRow.create({
        data: {
          importBatchId: batchId,
          rawName: rawName || "(vacio)",
          normalizedName: normalize(rawName || ""),
          date,
          quantitySold: (qty ?? new Decimal(0)).toString(),
          unitPrice: (price ?? new Decimal(0)).toString(),
          status: "ERROR",
          errorMessage: !rawName
            ? "Nombre de platillo vacio."
            : !date
              ? "Fecha no reconocida."
              : "Cantidad o precio no numerico.",
        },
      });
      continue;
    }

    const normalizedName = normalize(rawName);
    const alias = await prisma.dishAlias.findUnique({
      where: { sucursalId_normalizedName: { sucursalId, normalizedName } },
    });

    if (alias?.ignored) {
      await prisma.importRow.create({
        data: {
          importBatchId: batchId,
          rawName,
          normalizedName,
          date,
          quantitySold: qty.toString(),
          unitPrice: price.toString(),
          status: "IGNORED",
        },
      });
      continue;
    }

    if (alias?.recipeId) {
      // El renglon se guarda primero: el recalculo suma todos los que ya existen para ese
      // platillo y ese dia, y este tiene que estar entre ellos.
      await prisma.importRow.create({
        data: {
          importBatchId: batchId,
          rawName,
          normalizedName,
          date,
          quantitySold: qty.toString(),
          unitPrice: price.toString(),
          status: "MATCHED",
          matchedRecipeId: alias.recipeId,
        },
      });
      await recomputeDailySale(organizationId, sucursalId, alias.recipeId, date);
      rowsMatched += 1;
      continue;
    }

    await prisma.importRow.create({
      data: {
        importBatchId: batchId,
        rawName,
        normalizedName,
        date,
        quantitySold: qty.toString(),
        unitPrice: price.toString(),
        status: "PENDING",
      },
    });
    rowsPending += 1;
  }

  return { rowsMatched, rowsPending };
}

/**
 * Rearma la venta de un platillo en un dia a partir de los renglones importados.
 *
 * Varios nombres del punto de venta pueden caer en el mismo platillo ("AFFOGATO" y
 * "AFFOGATO ESP."): esas lineas se SUMAN, porque las dos son ventas de lo mismo. Antes la
 * segunda pisaba a la primera y esas ventas simplemente desaparecian del sistema.
 *
 * Sumar no puede ser a ciegas: volver a subir un dia ya importado tiene que reemplazarlo, no
 * apilarse encima. Por eso solo cuenta la importacion mas reciente que traiga ese platillo ese
 * dia, y se recalcula desde cero cada vez en vez de ir acumulando.
 *
 * El precio que queda es el promedio ponderado, para que cantidad x precio siga dando el dinero
 * que de verdad entro cuando los nombres se vendieron a precios distintos.
 */
export async function recomputeDailySale(
  organizationId: string,
  sucursalId: string,
  recipeId: string,
  date: Date,
) {
  // Homologar un platillo tarde vuelve a calcular la venta de ese dia; si el dia ya se
  // deposito, ese recalculo cambiaria una venta que el dinero ya explico.
  await exigirDiaSinDeposito(prisma, { organizationId, sucursalId, date });
  await exigirPeriodoAbierto(sucursalId, date, "Esa venta");

  const filas = await prisma.importRow.findMany({
    where: {
      matchedRecipeId: recipeId,
      status: "MATCHED",
      date,
      importBatch: { sucursalId },
    },
    select: {
      quantitySold: true,
      unitPrice: true,
      importBatchId: true,
      importBatch: { select: { createdAt: true, uploadedByUserId: true } },
    },
  });

  if (filas.length === 0) {
    // Ya no queda ningun renglon importado para ese dia: la venta que habian dejado se va con
    // ellos. Una venta capturada a mano no se toca.
    //
    // La sucursal es obligatoria aqui. Sin ella, recalcular un platillo de UNA sucursal borraba
    // la venta de ese platillo en TODAS las del negocio, aunque la consulta de arriba solo
    // hubiera mirado los renglones de esta.
    await prisma.dailySale.deleteMany({
      where: { organizationId, sucursalId, recipeId, date, source: "import" },
    });
    return;
  }

  const ultimo = filas.reduce((a, b) =>
    b.importBatch.createdAt > a.importBatch.createdAt ? b : a,
  );
  const delUltimo = filas.filter((f) => f.importBatchId === ultimo.importBatchId);

  let cantidad = new Decimal(0);
  let dinero = new Decimal(0);
  for (const fila of delUltimo) {
    const qty = new Decimal(fila.quantitySold.toString());
    cantidad = cantidad.plus(qty);
    dinero = dinero.plus(qty.times(new Decimal(fila.unitPrice.toString())));
  }
  const precio = cantidad.isZero() ? new Decimal(0) : dinero.dividedBy(cantidad);

  // El almacen del PLU, congelado en la venta. Solo en `create`: una venta que ya existe trae el
  // suyo, del dia que se cargo, y recalcular la cantidad no es razon para moverla de almacen.
  const receta = await prisma.recipe.findUnique({
    where: { id: recipeId },
    select: { warehouseId: true },
  });
  const warehouseId = await almacenDeLaVenta(organizationId, sucursalId, receta?.warehouseId);

  await prisma.dailySale.upsert({
    where: {
      organizationId_sucursalId_recipeId_date: { organizationId, sucursalId, recipeId, date },
    },
    create: {
      organizationId,
      sucursalId,
      recipeId,
      warehouseId,
      date,
      quantitySold: cantidad.toString(),
      unitPrice: precio.toDecimalPlaces(2).toString(),
      source: "import",
      importBatchId: ultimo.importBatchId,
      // La venta importada queda a nombre de quien subio el archivo que la trajo.
      createdByUserId: ultimo.importBatch.uploadedByUserId,
    },
    update: {
      quantitySold: cantidad.toString(),
      unitPrice: precio.toDecimalPlaces(2).toString(),
      source: "import",
      importBatchId: ultimo.importBatchId,
      createdByUserId: ultimo.importBatch.uploadedByUserId,
    },
  });
}

type PendingRow = {
  id: string;
  rawName: string;
  normalizedName: string;
  date: Date | null;
  quantitySold: Decimal;
  unitPrice: Decimal;
  importBatchId: string;
};

/**
 * Vincula un nombre del punto de venta con una receta: crea el alias y resuelve de una vez
 * TODAS las filas pendientes que traen ese mismo nombre.
 *
 * La decision es sobre el nombre, no sobre el renglon. Si el archivo trae diez ventas de
 * "COCA COLA", preguntar diez veces lo mismo es pura talacha: la respuesta ya se sabia desde la
 * primera. Devuelve cuantas filas quedaron resueltas, para poder decirlo en pantalla.
 */
export async function linkRowToRecipe(
  organizationId: string,
  sucursalId: string,
  row: PendingRow,
  recipeId: string,
): Promise<number> {
  await prisma.dishAlias.upsert({
    where: { sucursalId_normalizedName: { sucursalId, normalizedName: row.normalizedName } },
    create: {
      organizationId,
      sucursalId,
      externalName: row.rawName,
      normalizedName: row.normalizedName,
      recipeId,
    },
    update: { recipeId, ignored: false },
  });

  const pendientes = await prisma.importRow.findMany({
    where: {
      normalizedName: row.normalizedName,
      status: "PENDING",
      importBatch: { sucursalId },
    },
    select: { id: true, date: true },
  });

  if (pendientes.length > 0) {
    await prisma.importRow.updateMany({
      where: { id: { in: pendientes.map((p) => p.id) } },
      data: { status: "MATCHED", matchedRecipeId: recipeId },
    });
  }

  // La venta del dia se rearma una sola vez por fecha, no una por fila: si el archivo traia
  // diez renglones del mismo dia, el total del dia se suma una vez.
  const fechas = new Map<string, Date>();
  for (const pendiente of pendientes) {
    if (pendiente.date) fechas.set(pendiente.date.toISOString(), pendiente.date);
  }
  for (const fecha of fechas.values()) {
    await recomputeDailySale(organizationId, sucursalId, recipeId, fecha);
  }

  return pendientes.length;
}

/** Crea una receta nueva (platillo de menu) a partir de un ImportRow pendiente y la vincula. */
export async function createRecipeAndLinkRow(organizationId: string, sucursalId: string, row: PendingRow) {
  const recipe = await prisma.recipe.create({
    data: {
      organizationId,
      sucursalId,
      name: row.rawName,
      yieldQty: "1",
      yieldUnit: "PIECE",
      isMenuItem: true,
      sellingPrice: row.unitPrice.toString(),
    },
  });

  await linkRowToRecipe(organizationId, sucursalId, row, recipe.id);

  return recipe;
}

/** Marca un ImportRow pendiente como "nunca es un platillo" (propinas, descuentos, etc.). */
export async function ignoreRowPermanently(
  organizationId: string,
  sucursalId: string,
  row: PendingRow,
): Promise<number> {
  await prisma.dishAlias.upsert({
    where: { sucursalId_normalizedName: { sucursalId, normalizedName: row.normalizedName } },
    create: {
      organizationId,
      sucursalId,
      externalName: row.rawName,
      normalizedName: row.normalizedName,
      ignored: true,
    },
    update: { ignored: true, recipeId: null },
  });

  // Igual que al vincular: lo que se decide es que ese nombre nunca es un platillo, asi que se
  // aplica a todas sus filas pendientes de un jalon.
  const { count } = await prisma.importRow.updateMany({
    where: {
      normalizedName: row.normalizedName,
      status: "PENDING",
      importBatch: { sucursalId },
    },
    data: { status: "IGNORED" },
  });

  return count;
}

/**
 * A donde mandar a alguien cuando ya no le queda nada por resolver de una carga.
 *
 * Termina en "Ventas por dia" y con el periodo puesto en los dias que acaban de entrar: ahi se
 * ve de un golpe si la carga trajo lo que debia. Quedarse en la pantalla de homologar, que ya
 * no tiene nada que hacer, obliga a navegar a mano para ver el resultado.
 */
export async function destinoAlTerminarCarga(batchId: string): Promise<string> {
  const filas = await prisma.importRow.findMany({
    where: { importBatchId: batchId, status: "MATCHED", date: { not: null } },
    select: { date: true },
  });

  const dias = filas
    .map((f) => f.date!.toISOString().slice(0, 10))
    .sort();

  const params = new URLSearchParams({ vista: "dia", iva: "con", cargado: batchId });
  if (dias.length > 0) {
    params.set("from", dias[0]);
    params.set("to", dias[dias.length - 1]);
  }
  return `/sales?${params.toString()}`;
}
