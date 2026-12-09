import ExcelJS from "exceljs";
import { UNITS, UNIT_LABELS } from "@/lib/units";

/**
 * Plantilla para dar de alta recetas en bloque: platillos y subrecetas en el mismo archivo.
 *
 * Es la hermana mayor de la plantilla de PLU. Aquella son tres columnas y da de alta platillos
 * de menu nada mas; esta agrega rendimiento, unidad y el interruptor de "platillo vendible",
 * que es lo que permite cargar tambien las subrecetas (salsas, bases, masas): una subreceta si
 * tiene rendimiento de verdad -SALSA VERDE rinde 2 LT- y sin esas dos columnas no hay forma de
 * capturarla.
 *
 * El rendimiento se queda opcional para los platillos por la misma razon por la que la
 * plantilla de PLU no lo trae: un platillo que se vende rinde una pieza y siempre la misma, asi
 * que vacio se guarda como 1 PZA. En una subreceta si es obligatorio, porque ahi un 1 PZA
 * inventado descuadra el costo por unidad de todo lo que la use y nadie sabria por que.
 *
 * Trae dos hojas de captura: "Recetas" con el encabezado de cada una, e "Ingredientes" con lo
 * que lleva cada receta, a renglon por ingrediente. La segunda es opcional: un archivo sin ella
 * carga nada mas los encabezados, que es como funcionaba la primera version de esta plantilla.
 */
export async function buildRecipesTemplateWorkbook(
  categories: string[],
  productos: string[] = [],
  subrecetas: string[] = [],
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();

  // --- Hoja de captura ---
  const sheet = workbook.addWorksheet("Recetas");
  sheet.columns = [
    { header: "Nombre *", key: "name", width: 40 },
    { header: "Categoria", key: "category", width: 26 },
    { header: "Rendimiento", key: "yield", width: 14 },
    { header: "Unidad", key: "unit", width: 12 },
    { header: "Platillo vendible *", key: "menu", width: 18 },
    { header: "Precio de venta sin IVA", key: "price", width: 22 },
  ];

  const header = sheet.getRow(1);
  header.font = { bold: true, color: { argb: "FFF0EDE8" } };
  header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1C1B19" } };
  header.alignment = { vertical: "middle" };
  header.height = 22;
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  sheet.getColumn("price").numFmt = '"$"#,##0.00';

  // Tres ejemplos, en gris y cursiva para que se note que hay que borrarlos: un platillo sin
  // rendimiento (el caso normal), un platillo con rendimiento, y una subreceta.
  const ejemplos = [
    { name: "AVOCADO ROLL", category: "ROLLOS CLASICOS", yield: "", unit: "", menu: "Si", price: 146.55 },
    { name: "AGUACHILE 3 SALSAS ORDEN 200 GR", category: "AGUACHILES", yield: 200, unit: "G", menu: "Si", price: 241.38 },
    { name: "SALSA VERDE", category: "SALSAS", yield: 2, unit: "LT", menu: "No", price: "" },
  ];
  for (const ejemplo of ejemplos) {
    const row = sheet.addRow(ejemplo);
    row.font = { italic: true, color: { argb: "FF9A948A" } };
  }

  // Menus desplegables en las primeras 500 filas de captura.
  const unitList = UNITS.map((u) => UNIT_LABELS[u]).join(",");
  for (let i = 2; i <= 500; i++) {
    sheet.getCell(`D${i}`).dataValidation = {
      type: "list",
      allowBlank: true,
      formulae: [`"${unitList}"`],
      showErrorMessage: true,
      errorTitle: "Unidad no valida",
      error: `Usa una de estas: ${unitList}`,
    };
    sheet.getCell(`E${i}`).dataValidation = {
      type: "list",
      allowBlank: false,
      formulae: ['"Si,No"'],
      showErrorMessage: true,
      errorTitle: "Contesta Si o No",
      error: "Si = se vende en el menu y se guarda como PLU. No = es una subreceta.",
    };
    if (categories.length > 0) {
      sheet.getCell(`B${i}`).dataValidation = {
        type: "list",
        allowBlank: true,
        formulae: [`Listas!$A$2:$A$${categories.length + 1}`],
        showErrorMessage: false, // se permite escribir una categoria nueva
      };
    }
  }

  // --- Hoja de ingredientes ---
  const ing = workbook.addWorksheet("Ingredientes");
  ing.columns = [
    { header: "Receta *", key: "recipe", width: 40 },
    { header: "Ingrediente *", key: "ingredient", width: 40 },
    { header: "Cantidad *", key: "qty", width: 12 },
    { header: "Unidad *", key: "unit", width: 12 },
    { header: "Tipo", key: "tipo", width: 14 },
  ];
  const ingHeader = ing.getRow(1);
  ingHeader.font = { bold: true, color: { argb: "FFF0EDE8" } };
  ingHeader.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1C1B19" } };
  ingHeader.alignment = { vertical: "middle" };
  ingHeader.height = 22;
  ing.views = [{ state: "frozen", ySplit: 1 }];

  const ejemplosIng = [
    { recipe: "SALSA VERDE", ingredient: "TOMATILLO", qty: 1.5, unit: "KG", tipo: "" },
    { recipe: "SALSA VERDE", ingredient: "CHILE SERRANO", qty: 200, unit: "G", tipo: "" },
    { recipe: "AGUACHILE 3 SALSAS ORDEN 200 GR", ingredient: "CAMARON", qty: 200, unit: "G", tipo: "" },
    { recipe: "AGUACHILE 3 SALSAS ORDEN 200 GR", ingredient: "SALSA VERDE", qty: 60, unit: "ML", tipo: "Subreceta" },
  ];
  for (const ejemplo of ejemplosIng) {
    const row = ing.addRow(ejemplo);
    row.font = { italic: true, color: { argb: "FF9A948A" } };
  }

  for (let i = 2; i <= 2000; i++) {
    // La receta se elige de lo que tu mismo escribiste en la hoja de al lado. No es una lista
    // fija porque las recetas de este archivo todavia no existen en el sistema.
    ing.getCell(`A${i}`).dataValidation = {
      type: "list",
      allowBlank: true,
      formulae: ["Recetas!$A$2:$A$500"],
      showErrorMessage: false, // tambien vale una receta que ya existia de antes
    };
    if (productos.length > 0 || subrecetas.length > 0) {
      const total = productos.length + subrecetas.length;
      ing.getCell(`B${i}`).dataValidation = {
        type: "list",
        allowBlank: true,
        formulae: [`Listas!$D$2:$D$${total + 1}`],
        showErrorMessage: false, // tambien vale una subreceta de este mismo archivo
      };
    }
    ing.getCell(`D${i}`).dataValidation = {
      type: "list",
      allowBlank: false,
      formulae: [`"${unitList}"`],
      showErrorMessage: true,
      errorTitle: "Unidad no valida",
      error: `Usa una de estas: ${unitList}`,
    };
    ing.getCell(`E${i}`).dataValidation = {
      type: "list",
      allowBlank: true,
      formulae: ['"Producto,Subreceta"'],
      showErrorMessage: false,
    };
  }

  // --- Hoja de instrucciones ---
  const guia = workbook.addWorksheet("Instrucciones");
  guia.columns = [
    { header: "Columna", key: "col", width: 24 },
    { header: "Obligatorio", key: "req", width: 14 },
    { header: "Que va aqui", key: "desc", width: 95 },
  ];
  const guiaHeader = guia.getRow(1);
  guiaHeader.font = { bold: true, color: { argb: "FFF0EDE8" } };
  guiaHeader.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1C1B19" } };

  const filas: [string, string, string][] = [
    [
      "Nombre",
      "Si",
      "Como lo vas a buscar. No se puede repetir en todo el negocio: una receta es de la empresa, no de una sucursal, asi que si ya existe con ese nombre (aunque este archivada) la fila se reporta y no se duplica.",
    ],
    [
      "Categoria",
      "No",
      "Para agrupar y filtrar, y es de donde cuelga el grupo de costo en el Estado de Resultados. Si escribes una que no existe, el sistema la crea sola. Vacio = sin categoria.",
    ],
    [
      "Rendimiento",
      "Depende",
      "Cuanto sale de la receta completa. OBLIGATORIO en subrecetas (si SALSA VERDE rinde 2 litros, pon 2). En platillos vendibles dejalo vacio: un platillo rinde una pieza y el sistema pone 1 PZA solo, que es lo que hace que el costo del platillo y el costo por unidad sean el mismo numero.",
    ],
    [
      "Unidad",
      "Depende",
      `En que se mide ese rendimiento. Obligatoria si capturaste rendimiento. Opciones: ${UNITS.map((u) => UNIT_LABELS[u]).join(", ")}.`,
    ],
    [
      "Platillo vendible",
      "Si",
      'Si = se vende en el menu, se guarda como PLU y aparece en Ingenieria de menu y en la captura de ventas. No = es una subreceta (salsa, base, masa) que solo se usa dentro de otras recetas.',
    ],
    [
      "Precio de venta sin IVA",
      "Depende",
      "Lo que cobras por el platillo SIN IVA. Obligatorio cuando Platillo vendible = Si, porque sin precio no hay costo porcentual ni Ingenieria de menu. En subrecetas dejalo vacio: una subreceta no se vende. Si tu precio de carta trae IVA, divide entre 1.16 antes de capturarlo.",
    ],
    [
      "",
      "",
      "HOJA DE INGREDIENTES (opcional). Si no la llenas, las recetas se crean vacias y les pones lo que llevan despues, a mano o con Recetas > Cargar costos.",
    ],
    [
      "Receta",
      "Si",
      "A que receta le estas poniendo este ingrediente. Tiene que llamarse igual que en la hoja Recetas, o ser una receta que ya exista en el sistema.",
    ],
    [
      "Ingrediente",
      "Si",
      "Un producto de tu catalogo, o una subreceta (puede ser una de este mismo archivo: no importa el orden en que las pongas). Tiene que existir ya o venir en este archivo; aqui no se crean productos.",
    ],
    [
      "Cantidad",
      "Si",
      "Cuanto lleva la receta COMPLETA, no una porcion. Si SALSA VERDE rinde 2 LT y lleva kilo y medio de tomatillo, pon 1.5.",
    ],
    [
      "Unidad",
      "Si",
      `En que mides esa cantidad. Tiene que ser compatible con el ingrediente: un producto que se mide en KG se captura en G o KG, nunca en ML. Opciones: ${UNITS.map((u) => UNIT_LABELS[u]).join(", ")}.`,
    ],
    [
      "Tipo",
      "No",
      'Dejalo vacio casi siempre: el sistema sabe solo si el nombre es un producto o una subreceta. Solo hace falta cuando tienes un producto y una receta que se llaman IGUAL, y entonces escribes Producto o Subreceta para decir cual de los dos.',
    ],
  ];
  for (const [col, req, desc] of filas) {
    const row = guia.addRow({ col, req, desc });
    row.alignment = { vertical: "top", wrapText: true };
    row.getCell("col").font = { bold: true };
  }

  guia.addRow({});
  const nota = guia.addRow({
    col: "Antes de subir",
    req: "",
    desc: "Borra las filas de ejemplo de las DOS hojas (van en gris cursiva). Si una fila tiene un error, no se carga nada -ni las recetas ni los ingredientes-: te digo en que hoja, que fila y que corregir, lo arreglas y vuelves a subir el mismo archivo.",
  });
  nota.font = { bold: true };
  nota.alignment = { vertical: "top", wrapText: true };

  // --- Hoja de listas (alimenta los desplegables) ---
  const listas = workbook.addWorksheet("Listas");
  listas.columns = [
    { header: "Categorias existentes", key: "cat", width: 30 },
    { header: "Unidades validas", key: "unit", width: 18 },
    { header: "Platillo vendible", key: "menu", width: 18 },
    { header: "Ingredientes que ya existen", key: "ing", width: 40 },
  ];
  listas.getRow(1).font = { bold: true };
  // Productos y subrecetas van en la MISMA columna porque el desplegable de la hoja de
  // ingredientes es uno solo: quien captura no tiene por que saber de que lado esta cada cosa.
  const ingredientesExistentes = [...productos, ...subrecetas];
  const maxFilas = Math.max(categories.length, UNITS.length, 2, ingredientesExistentes.length);
  for (let i = 0; i < maxFilas; i++) {
    listas.addRow({
      cat: categories[i] ?? "",
      unit: UNITS[i] ? UNIT_LABELS[UNITS[i]] : "",
      menu: ["Si", "No"][i] ?? "",
      ing: ingredientesExistentes[i] ?? "",
    });
  }

  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}
