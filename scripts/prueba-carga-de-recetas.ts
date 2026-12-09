import ExcelJS from "exceljs";
import { prisma } from "../lib/prisma";
import { parseRecipesWorkbook } from "../lib/excel/import-recipes";
import { buildRecipesTemplateWorkbook } from "../lib/excel/export-recipes-template";
import { ponerIngredientes, ErroresDeIngredientes } from "../lib/recipes/cargar-ingredientes";
import { UNITS, UNIT_META, type UnitValue } from "../lib/units";

/**
 * Prueba de la carga masiva de recetas.
 *
 * Dos partes:
 *
 *   1. El lector, contra archivos armados en memoria. Ahi viven todas las reglas (que el
 *      rendimiento sea obligatorio en subrecetas y no en platillos, que el precio sea al reves,
 *      los duplicados, las columnas movidas de lugar), y se pueden probar sin tocar la base.
 *
 *   2. El guardado, contra la base de produccion DENTRO DE UNA TRANSACCION QUE SE DESHACE. Eso
 *      prueba lo que un archivo en memoria no puede: que el nombre unico por negocio truene
 *      como debe y que createMany acepte estas columnas tal cual. No queda nada: la transaccion
 *      revienta a proposito al final.
 *
 * Se corre con:
 *   npx --no-install tsx --env-file=.env scripts/prueba-carga-de-recetas.ts
 */

let fallas = 0;
let revisiones = 0;

function checa(condicion: boolean, mensaje: string): void {
  revisiones++;
  if (!condicion) {
    fallas++;
    console.log(`  FALLA  ${mensaje}`);
  }
}

type Celda = string | number | null;

/** Arma un archivo como el que subiria el usuario, con los encabezados de la plantilla. */
async function archivo(
  filas: Celda[][],
  encabezados: string[] = [
    "Nombre *",
    "Categoria",
    "Rendimiento",
    "Unidad",
    "Platillo vendible *",
    "Precio de venta sin IVA",
  ],
  ingredientes?: Celda[][],
  encabezadosIng: string[] = ["Receta *", "Ingrediente *", "Cantidad *", "Unidad *", "Tipo"],
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const hoja = wb.addWorksheet("Recetas");
  hoja.addRow(encabezados);
  for (const fila of filas) hoja.addRow(fila);
  if (ingredientes) {
    const hojaIng = wb.addWorksheet("Ingredientes");
    hojaIng.addRow(encabezadosIng);
    for (const fila of ingredientes) hojaIng.addRow(fila);
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

async function pruebaDelLector() {
  console.log("\n--- El lector ---");

  // Lo normal: un platillo sin rendimiento, un platillo con rendimiento, una subreceta.
  {
    const { rows, errors } = await parseRecipesWorkbook(
      await archivo([
        ["AVOCADO ROLL", "ROLLOS", null, null, "Si", 146.55],
        ["AGUACHILE 200 GR", "AGUACHILES", 200, "G", "Si", 241.38],
        ["SALSA VERDE", "SALSAS", 2, "LT", "No", null],
      ]),
    );
    checa(errors.length === 0, `Un archivo bueno no deberia dar errores: ${JSON.stringify(errors)}`);
    checa(rows.length === 3, `Esperaba 3 filas, llegaron ${rows.length}`);

    const [plu, conRendimiento, sub] = rows;
    // Un platillo sin rendimiento se guarda como 1 PZA: asi el costo del platillo y el costo
    // por unidad son el mismo numero.
    checa(plu?.yieldQty === "1" && plu?.yieldUnit === "PIECE", "El platillo sin rendimiento deberia quedar en 1 PZA");
    checa(plu?.isMenuItem === true, "Si deberia dejarlo como platillo vendible");
    checa(plu?.sellingPrice === "146.55", `Precio mal leido: ${plu?.sellingPrice}`);
    checa(conRendimiento?.yieldQty === "200" && conRendimiento?.yieldUnit === "G", "200 G mal leido");
    checa(sub?.isMenuItem === false, "No deberia dejarlo como subreceta");
    checa(sub?.yieldUnit === "L", `LT deberia guardarse como L, llego ${sub?.yieldUnit}`);
    checa(sub?.sellingPrice === null, "Una subreceta no deberia traer precio");
    checa(sub?.categoryName === "SALSAS", "Categoria mal leida");
  }

  // Una subreceta sin rendimiento se rechaza: inventarle 1 PZA descuadra el costo por unidad
  // de todo lo que la use.
  {
    const { rows, errors } = await parseRecipesWorkbook(
      await archivo([["SALSA SIN RENDIMIENTO", "SALSAS", null, null, "No", null]]),
    );
    checa(rows.length === 0 && errors.length === 1, "Una subreceta sin rendimiento deberia fallar");
    checa(
      errors[0]?.message.includes("rendimiento") === true,
      `El error deberia hablar del rendimiento: ${errors[0]?.message}`,
    );
  }

  // Un platillo sin precio tampoco pasa: sin precio no hay costo porcentual.
  {
    const { errors } = await parseRecipesWorkbook(
      await archivo([["PLATILLO SIN PRECIO", "ROLLOS", null, null, "Si", null]]),
    );
    checa(errors.length === 1 && errors[0].message.includes("precio"), "Un platillo sin precio deberia fallar");
  }

  // Una subreceta CON precio tambien: o es platillo o no se vende, pero no las dos.
  {
    const { errors } = await parseRecipesWorkbook(
      await archivo([["SALSA CON PRECIO", "SALSAS", 2, "LT", "No", 90]]),
    );
    checa(errors.length === 1 && errors[0].message.includes("subreceta"), "Una subreceta con precio deberia fallar");
  }

  // Rendimiento sin unidad no se adivina: 200 puede ser gramos o mililitros.
  {
    const { errors } = await parseRecipesWorkbook(
      await archivo([["ALGO", "SALSAS", 200, null, "No", null]]),
    );
    checa(errors.length === 1 && errors[0].message.includes("unidad"), "Rendimiento sin unidad deberia fallar");
  }

  // Nombres repetidos dentro del mismo archivo.
  {
    const { errors } = await parseRecipesWorkbook(
      await archivo([
        ["AVOCADO ROLL", "ROLLOS", null, null, "Si", 146],
        ["avocado roll", "ROLLOS", null, null, "Si", 150],
      ]),
    );
    checa(errors.length === 1 && errors[0].excelRow === 3, "Deberia cachar el nombre repetido en la fila 3");
  }

  // Lo que cuenta como Si y como No, con acento y en variantes.
  {
    const { rows, errors } = await parseRecipesWorkbook(
      await archivo([
        ["A", null, null, null, "SÍ", 10],
        ["B", null, 1, "PZA", "n", null],
        ["C", null, 1, "PZA", "SUBRECETA", null],
      ]),
    );
    checa(errors.length === 0, `Si/No en variantes no deberia fallar: ${JSON.stringify(errors)}`);
    checa(
      rows.map((r) => r.isMenuItem).join(",") === "true,false,false",
      `Si/No mal interpretado: ${rows.map((r) => r.isMenuItem).join(",")}`,
    );
  }

  // Un Si/No que no se entiende se reporta, no se adivina.
  {
    const { errors } = await parseRecipesWorkbook(
      await archivo([["D", null, null, null, "tal vez", 10]]),
    );
    checa(errors.length === 1 && errors[0].message.includes("Si o No"), "Un vendible ilegible deberia fallar");
  }

  // Numeros copiados y pegados de otro archivo: "$1,250.50".
  {
    const { rows, errors } = await parseRecipesWorkbook(
      await archivo([["E", null, null, null, "Si", "$1,250.50"]]),
    );
    checa(errors.length === 0 && rows[0]?.sellingPrice === "1250.5", `Precio con $ y coma mal leido: ${rows[0]?.sellingPrice}`);
  }

  // Una unidad inventada se rechaza con la lista de las validas.
  {
    const { errors } = await parseRecipesWorkbook(
      await archivo([["F", null, 2, "CUCHARADAS", "No", null]]),
    );
    checa(errors.length === 1 && errors[0].message.includes("PZA"), "Una unidad invalida deberia listar las validas");
  }

  // Columnas en otro orden: se buscan por encabezado, no por posicion.
  {
    const { rows, errors } = await parseRecipesWorkbook(
      await archivo(
        [["G", "Si", 146.55, "ROLLOS"]],
        ["Nombre", "Platillo vendible", "Precio de venta sin IVA", "Categoria"],
      ),
    );
    checa(errors.length === 0, `Columnas en otro orden deberian leerse: ${JSON.stringify(errors)}`);
    checa(
      rows[0]?.sellingPrice === "146.55" && rows[0]?.categoryName === "ROLLOS",
      `Columnas movidas mal leidas: ${JSON.stringify(rows[0])}`,
    );
  }

  // Sin la columna de vendible no se carga nada: adivinarlo seria peor.
  {
    const { errors } = await parseRecipesWorkbook(
      await archivo([["H", "ROLLOS", null, null]], ["Nombre", "Categoria", "Rendimiento", "Unidad"]),
    );
    checa(
      errors.length === 1 && errors[0].message.includes("Platillo vendible"),
      "Sin la columna de vendible deberia avisar cual falta",
    );
  }

  // Las filas vacias que quedan al borrar los ejemplos se ignoran.
  {
    const { rows, errors } = await parseRecipesWorkbook(
      await archivo([
        ["I", null, null, null, "Si", 10],
        [null, null, null, null, null, null],
      ]),
    );
    checa(rows.length === 1 && errors.length === 0, "Las filas vacias deberian ignorarse");
  }

  // La plantilla que se descarga tiene que poder leerse: sus ejemplos son filas validas.
  {
    const plantilla = await buildRecipesTemplateWorkbook(["ROLLOS CLASICOS", "SALSAS"]);
    const { rows, errors } = await parseRecipesWorkbook(plantilla);
    checa(errors.length === 0, `La plantilla no se lee a si misma: ${JSON.stringify(errors)}`);
    checa(rows.length === 3, `La plantilla deberia traer 3 ejemplos, trajo ${rows.length}`);
    checa(
      rows.filter((r) => r.isMenuItem).length === 2,
      "La plantilla deberia traer dos platillos y una subreceta",
    );
  }
}

async function pruebaDeIngredientes() {
  console.log("\n--- El lector de ingredientes ---");

  // Lo normal.
  {
    const { ingredientes, errors } = await parseRecipesWorkbook(
      await archivo(
        [["SALSA VERDE", "SALSAS", 2, "LT", "No", null]],
        undefined,
        [
          ["SALSA VERDE", "TOMATILLO", 1.5, "KG", null],
          ["SALSA VERDE", "CHILE SERRANO", 200, "G", "Producto"],
        ],
      ),
    );
    checa(errors.length === 0, `Ingredientes buenos no deberian fallar: ${JSON.stringify(errors)}`);
    checa(ingredientes.length === 2, `Esperaba 2 ingredientes, llegaron ${ingredientes.length}`);
    checa(ingredientes[0]?.quantity === "1.5" && ingredientes[0]?.unit === "KG", "Cantidad/unidad mal leidas");
    checa(ingredientes[0]?.tipo === null, "Sin Tipo deberia quedar en null");
    checa(ingredientes[1]?.tipo === "PRODUCTO", "Tipo Producto mal leido");
  }

  // Un archivo sin hoja de Ingredientes sigue cargando: es la plantilla anterior.
  {
    const { ingredientes, errors } = await parseRecipesWorkbook(
      await archivo([["A", null, null, null, "Si", 10]]),
    );
    checa(errors.length === 0 && ingredientes.length === 0, "Sin hoja de ingredientes deberia cargar igual");
  }

  // El mismo ingrediente dos veces en la misma receta: la segunda pisaria a la primera.
  {
    const { errors } = await parseRecipesWorkbook(
      await archivo([["SALSA", "SALSAS", 2, "LT", "No", null]], undefined, [
        ["SALSA", "TOMATILLO", 1, "KG", null],
        ["SALSA", "tomatillo", 2, "KG", null],
      ]),
    );
    checa(errors.length === 1 && errors[0].hoja === "Ingredientes", "Deberia cachar el ingrediente repetido");
    checa(errors[0]?.excelRow === 3, `Deberia senalar la fila 3, senalo la ${errors[0]?.excelRow}`);
  }

  // Faltantes y numeros malos.
  {
    const { errors } = await parseRecipesWorkbook(
      await archivo([["S", "SALSAS", 2, "LT", "No", null]], undefined, [
        [null, "TOMATILLO", 1, "KG", null],
        ["S", null, 1, "KG", null],
        ["S", "CEBOLLA", null, "KG", null],
        ["S", "AJO", "mucho", "KG", null],
        ["S", "SAL", 0, "KG", null],
        ["S", "AGUA", 1, "CUCHARADA", null],
        ["S", "LIMON", 1, "KG", "tal vez"],
      ]),
    );
    checa(errors.length === 7, `Esperaba 7 errores de ingredientes, llegaron ${errors.length}`);
    checa(
      errors.every((e) => e.hoja === "Ingredientes"),
      "Todos deberian venir marcados como de la hoja Ingredientes",
    );
  }

  // Columnas en otro orden, igual que en la hoja de Recetas.
  {
    const { ingredientes, errors } = await parseRecipesWorkbook(
      await archivo(
        [["S", "SALSAS", 2, "LT", "No", null]],
        undefined,
        [["KG", 1.5, "TOMATILLO", "S"]],
        ["Unidad", "Cantidad", "Ingrediente", "Receta"],
      ),
    );
    checa(errors.length === 0, `Columnas movidas deberian leerse: ${JSON.stringify(errors)}`);
    checa(
      ingredientes[0]?.recipeName === "S" && ingredientes[0]?.ingredientName === "TOMATILLO",
      `Columnas movidas mal leidas: ${JSON.stringify(ingredientes[0])}`,
    );
  }

  // La plantilla que se descarga tiene que leerse a si misma, con todo y sus ejemplos.
  {
    const plantilla = await buildRecipesTemplateWorkbook(
      ["SALSAS", "AGUACHILES"],
      ["TOMATILLO", "CHILE SERRANO", "CAMARON"],
      ["SALSA VERDE"],
    );
    const { rows, ingredientes, errors } = await parseRecipesWorkbook(plantilla);
    checa(errors.length === 0, `La plantilla no se lee a si misma: ${JSON.stringify(errors)}`);
    checa(rows.length === 3, `Esperaba 3 recetas de ejemplo, llegaron ${rows.length}`);
    checa(ingredientes.length === 4, `Esperaba 4 ingredientes de ejemplo, llegaron ${ingredientes.length}`);
    checa(
      ingredientes.some((i) => i.tipo === "SUBRECETA"),
      "Los ejemplos deberian incluir una subreceta usada como ingrediente",
    );
  }
}

async function pruebaDelGuardado() {
  console.log("\n--- El guardado (en una transaccion que se deshace) ---");

  const sucursal = await prisma.sucursal.findFirst({
    select: { id: true, organizationId: true, name: true },
    orderBy: { name: "asc" },
  });
  if (!sucursal) {
    console.log("  No hay sucursales: no se puede ensayar el guardado.");
    return;
  }

  const marca = `ZZ PRUEBA ${Date.now()}`;
  const yaExistia = await prisma.recipe.findFirst({
    where: { organizationId: sucursal.organizationId },
    select: { name: true },
  });

  const DESHACER = "ensayo terminado, se deshace";
  try {
    await prisma.$transaction(async (tx) => {
      await tx.recipe.createMany({
        data: [
          {
            organizationId: sucursal.organizationId,
            sucursalId: sucursal.id,
            name: `${marca} PLATILLO`,
            yieldQty: "1",
            yieldUnit: "PIECE",
            isMenuItem: true,
            sellingPrice: "146.55",
          },
          {
            organizationId: sucursal.organizationId,
            sucursalId: sucursal.id,
            name: `${marca} SUBRECETA`,
            yieldQty: "2",
            yieldUnit: "L",
            isMenuItem: false,
            sellingPrice: null,
          },
        ],
      });

      const creadas = await tx.recipe.findMany({
        where: { organizationId: sucursal.organizationId, name: { startsWith: marca } },
        select: { id: true, isMenuItem: true, yieldUnit: true, sellingPrice: true },
      });
      checa(creadas.length === 2, `Esperaba crear 2 recetas, se crearon ${creadas.length}`);
      checa(
        creadas.some((r) => r.isMenuItem && String(r.sellingPrice) === "146.55"),
        "El platillo no quedo con su precio",
      );
      checa(
        creadas.some((r) => !r.isMenuItem && r.yieldUnit === "L"),
        "La subreceta no quedo en litros",
      );

      await tx.recipeActivity.createMany({
        data: creadas.map((r) => ({
          organizationId: sucursal.organizationId,
          sucursalId: sucursal.id,
          recipeId: r.id,
          type: "CREATED" as const,
          message: "Dada de alta en carga masiva de recetas",
          createdByUserId: null,
        })),
      });
      const bitacora = await tx.recipeActivity.count({
        where: { recipeId: { in: creadas.map((r) => r.id) } },
      });
      checa(bitacora === 2, `La bitacora deberia tener 2 renglones, tiene ${bitacora}`);

      // El nombre unico por negocio tiene que doler: es lo que impide duplicar el recetario.
      if (yaExistia) {
        let trono = false;
        try {
          await tx.$executeRaw`SAVEPOINT prueba_duplicado`;
          await tx.recipe.create({
            data: {
              organizationId: sucursal.organizationId,
              sucursalId: sucursal.id,
              name: yaExistia.name,
              yieldQty: "1",
              yieldUnit: "PIECE",
              isMenuItem: true,
            },
          });
        } catch {
          trono = true;
        }
        await tx.$executeRaw`ROLLBACK TO SAVEPOINT prueba_duplicado`;
        checa(trono, "Dar de alta un nombre que ya existe deberia reventar y no lo hizo");
      }

      throw new Error(DESHACER);
    });
  } catch (error) {
    if (!(error instanceof Error) || error.message !== DESHACER) throw error;
  }

  // Y no quedo nada.
  const sobrantes = await prisma.recipe.count({ where: { name: { startsWith: marca } } });
  checa(sobrantes === 0, `El ensayo dejo ${sobrantes} recetas en la base; deberia dejar cero`);
}

/**
 * El guardado de ingredientes contra la base, dentro de una transaccion que se deshace.
 *
 * Aqui esta el riesgo de verdad: resolver nombres contra productos y recetas, que las unidades
 * midan lo mismo, y que una subreceta no se meta dentro de si misma. Nada de eso se puede
 * probar con un archivo en memoria.
 */
async function pruebaDeGuardarIngredientes() {
  console.log("\n--- Guardar ingredientes (en una transaccion que se deshace) ---");

  const sucursal = await prisma.sucursal.findFirst({
    select: { id: true, organizationId: true, name: true },
    orderBy: { name: "asc" },
  });
  if (!sucursal) {
    console.log("  No hay sucursales: no se puede ensayar.");
    return;
  }
  const org = sucursal.organizationId;

  // Un producto de verdad, para probar la compatibilidad de unidades contra su unidad base.
  const producto = await prisma.product.findFirst({
    where: { organizationId: org },
    select: { name: true, baseUnit: true },
  });
  if (!producto) {
    console.log("  Ese negocio no tiene productos: no se puede ensayar.");
    return;
  }
  // Las unidades internas (G, KG, ML, L, OZ, PIECE), no las etiquetas: es lo que trae ya
  // resuelto el lector. Una buena mide lo mismo que la unidad base del producto; una mala, no.
  const tipoBase = UNIT_META[producto.baseUnit as UnitValue].type;
  const unidadBuena = UNITS.find((u) => UNIT_META[u].type === tipoBase)!;
  const unidadMala = UNITS.find((u) => UNIT_META[u].type !== tipoBase)!;

  const marca = `ZZ PRUEBA ${Date.now()}`;
  const DESHACER = "ensayo terminado, se deshace";
  const base = { organizationId: org, sucursalId: sucursal.id, userId: null };

  const fila = (
    excelRow: number,
    recipeName: string,
    ingredientName: string,
    quantity: string,
    unit: UnitValue,
    tipo: "PRODUCTO" | "SUBRECETA" | null = null,
  ) => ({ excelRow, recipeName, ingredientName, quantity, unit, tipo });

  try {
    await prisma.$transaction(
      async (tx) => {
        await tx.recipe.createMany({
          data: [
            { organizationId: org, sucursalId: sucursal.id, name: `${marca} SALSA`, yieldQty: "2", yieldUnit: "L", isMenuItem: false },
            { organizationId: org, sucursalId: sucursal.id, name: `${marca} PLATILLO`, yieldQty: "1", yieldUnit: "PIECE", isMenuItem: true, sellingPrice: "100" },
          ],
        });

        // Lo normal: un producto y una subreceta de este mismo archivo, en ese orden inverso
        // (el platillo usa la salsa, que se definio antes, pero podria ser al reves).
        const ok = await ponerIngredientes(tx, {
          ...base,
          ingredientes: [
            fila(2, `${marca} SALSA`, producto.name, "1.5", unidadBuena),
            fila(3, `${marca} PLATILLO`, `${marca} SALSA`, "60", "ML" as UnitValue),
          ],
        });
        checa(ok.ingredientesPuestos === 2, `Esperaba 2 ingredientes, se pusieron ${ok.ingredientesPuestos}`);
        checa(ok.recetasConIngredientes === 2, `Esperaba 2 recetas tocadas, fueron ${ok.recetasConIngredientes}`);

        const guardados = await tx.recipeItem.findMany({
          where: { recipe: { name: { startsWith: marca } } },
          select: { productId: true, subRecipeId: true, quantity: true, unit: true },
        });
        checa(guardados.length === 2, `En la base deberia haber 2 renglones, hay ${guardados.length}`);
        checa(guardados.some((g) => g.productId !== null), "Faltó el ingrediente que es producto");
        checa(guardados.some((g) => g.subRecipeId !== null), "Faltó el ingrediente que es subreceta");

        // Volver a cargar REEMPLAZA, no acumula: subir el mismo archivo dos veces tiene que
        // dejar la receta igual.
        await ponerIngredientes(tx, {
          ...base,
          ingredientes: [fila(2, `${marca} SALSA`, producto.name, "3", unidadBuena)],
        });
        const despues = await tx.recipeItem.findMany({
          where: { recipe: { name: `${marca} SALSA` } },
          select: { quantity: true },
        });
        checa(despues.length === 1, `Recargar deberia dejar 1 renglon, dejo ${despues.length}`);
        checa(String(despues[0]?.quantity) === "3", `La cantidad deberia quedar en 3, quedo en ${despues[0]?.quantity}`);

        const falla = async (ingredientes: Parameters<typeof ponerIngredientes>[1]["ingredientes"], queDeberiaDecir: string) => {
          await tx.$executeRaw`SAVEPOINT prueba_ing`;
          let mensaje: string | null = null;
          try {
            await ponerIngredientes(tx, { ...base, ingredientes });
          } catch (e) {
            if (e instanceof ErroresDeIngredientes) mensaje = e.errores.map((x) => x.message).join(" | ");
            else throw e;
          }
          await tx.$executeRaw`ROLLBACK TO SAVEPOINT prueba_ing`;
          checa(
            mensaje !== null && mensaje.toLowerCase().includes(queDeberiaDecir.toLowerCase()),
            `Esperaba un error que dijera "${queDeberiaDecir}", llego: ${mensaje ?? "ninguno"}`,
          );
        };

        await falla([fila(2, "RECETA QUE NO EXISTE", producto.name, "1", unidadBuena)], "No hay ninguna receta");
        await falla([fila(2, `${marca} SALSA`, "INGREDIENTE QUE NO EXISTE", "1", "KG" as UnitValue)], "no se crean desde aqui");
        await falla([fila(2, `${marca} SALSA`, producto.name, "1", unidadMala)], "no se puede capturar en");
        // Una subreceta dentro de si misma.
        await falla([fila(2, `${marca} SALSA`, `${marca} SALSA`, "1", "ML" as UnitValue)], "circular");
        // Y un ciclo de dos pasos: el platillo ya usa la salsa, asi que la salsa no puede usar
        // al platillo. (El platillo rinde PZA, asi que la cantidad va en PZA.)
        await falla([fila(2, `${marca} SALSA`, `${marca} PLATILLO`, "1", "PIECE" as UnitValue)], "circular");

        throw new Error(DESHACER);
      },
      { timeout: 120_000, maxWait: 15_000 },
    );
  } catch (error) {
    if (!(error instanceof Error) || error.message !== DESHACER) throw error;
  }

  const sobrantes = await prisma.recipe.count({ where: { name: { startsWith: marca } } });
  checa(sobrantes === 0, `El ensayo dejo ${sobrantes} recetas en la base; deberia dejar cero`);
}

async function main() {
  await pruebaDelLector();
  await pruebaDeIngredientes();
  await pruebaDelGuardado();
  await pruebaDeGuardarIngredientes();
  console.log(`\n${revisiones} comprobaciones, ${fallas} fallas.`);
  if (fallas > 0) process.exitCode = 1;
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
