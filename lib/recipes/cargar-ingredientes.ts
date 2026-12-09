import { prisma } from "@/lib/prisma";
import { UNITS, UNIT_LABELS, UNIT_META, type UnitValue } from "@/lib/units";
import type { ParsedIngredientRow, RowError } from "@/lib/excel/import-recipes";

/** Revienta la transaccion llevandose los errores de fila dentro. */
export class ErroresDeIngredientes extends Error {
  constructor(readonly errores: RowError[]) {
    super("Hay ingredientes que no se pudieron resolver.");
    this.name = "ErroresDeIngredientes";
  }
}

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

/**
 * Resuelve cada ingrediente por nombre y lo guarda.
 *
 * Corre con las recetas del archivo YA creadas dentro de la misma transaccion, que es lo que
 * permite que una receta use como ingrediente a otra del mismo archivo sin importar el orden
 * de las filas.
 *
 * Acumula TODOS los errores antes de rendirse, en vez de tronar en el primero: corregir un
 * archivo de cuatrocientos renglones de uno en uno, subiendolo cada vez, es trabajo de una
 * tarde.
 */
export async function ponerIngredientes(
  tx: Tx,
  datos: {
    organizationId: string;
    sucursalId: string;
    /** Null solo en los ensayos: en la app siempre hay alguien detras. */
    userId: string | null;
    ingredientes: ParsedIngredientRow[];
  },
): Promise<{ ingredientesPuestos: number; recetasConIngredientes: number }> {
  const { organizationId, ingredientes } = datos;
  const errores: RowError[] = [];
  const push = (excelRow: number, message: string) =>
    errores.push({ excelRow, message, hoja: "Ingredientes" });

  const [recetas, productos] = await Promise.all([
    tx.recipe.findMany({
      where: { organizationId },
      select: { id: true, name: true, yieldUnit: true },
    }),
    tx.product.findMany({
      where: { organizationId },
      select: { id: true, name: true, baseUnit: true },
    }),
  ]);

  // Los nombres se comparan en mayusculas, y el indice unico de la base NO ignora
  // mayusculas: "Camaron" y "CAMARON" son dos productos distintos para Postgres y el mismo
  // para esta busqueda. Cuando pasa, no se adivina cual de los dos.
  const recetaPorNombre = new Map(recetas.map((r) => [r.name.toUpperCase(), r]));
  const productoPorNombre = new Map<string, { id: string; name: string; baseUnit: string } | "ambiguo">();
  for (const p of productos) {
    const clave = p.name.toUpperCase();
    productoPorNombre.set(clave, productoPorNombre.has(clave) ? "ambiguo" : p);
  }

  // El grafo de subrecetas, para no dejar pasar una referencia circular. Arranca con lo que ya
  // hay y va creciendo con lo que este archivo agrega: asi se cachan tanto el ciclo contra el
  // recetario viejo como el que el propio archivo se arma consigo mismo.
  const usa = new Map<string, Set<string>>();
  const itemsPrevios = await tx.recipeItem.findMany({
    where: { subRecipeId: { not: null }, recipe: { organizationId } },
    select: { recipeId: true, subRecipeId: true },
  });
  for (const item of itemsPrevios) {
    if (!item.subRecipeId) continue;
    const set = usa.get(item.recipeId) ?? new Set<string>();
    set.add(item.subRecipeId);
    usa.set(item.recipeId, set);
  }

  const hariaCiclo = (recipeId: string, subRecipeId: string): boolean => {
    if (recipeId === subRecipeId) return true;
    const vistos = new Set<string>();
    const pila = [subRecipeId];
    while (pila.length > 0) {
      const actual = pila.pop()!;
      if (actual === recipeId) return true;
      if (vistos.has(actual)) continue;
      vistos.add(actual);
      for (const siguiente of usa.get(actual) ?? []) pila.push(siguiente);
    }
    return false;
  };

  const porGuardar: {
    recipeId: string;
    productId: string | null;
    subRecipeId: string | null;
    quantity: string;
    unit: UnitValue;
    sortOrder: number;
  }[] = [];
  const ordenPorReceta = new Map<string, number>();

  for (const fila of ingredientes) {
    const receta = recetaPorNombre.get(fila.recipeName.toUpperCase());
    if (!receta) {
      push(
        fila.excelRow,
        `No hay ninguna receta que se llame "${fila.recipeName}". Revisa que este escrita igual que en la hoja Recetas.`,
      );
      continue;
    }

    const clave = fila.ingredientName.toUpperCase();
    const comoProducto = fila.tipo === "SUBRECETA" ? undefined : productoPorNombre.get(clave);
    const comoSubreceta = fila.tipo === "PRODUCTO" ? undefined : recetaPorNombre.get(clave);

    if (comoProducto === "ambiguo") {
      push(
        fila.excelRow,
        `Hay mas de un producto llamado "${fila.ingredientName}" en el negocio. Cambiale el nombre a uno de los dos para poder distinguirlos.`,
      );
      continue;
    }

    // Un producto y una subreceta que se llaman igual: la columna Tipo existe justo para esto.
    if (comoProducto && comoSubreceta) {
      push(
        fila.excelRow,
        `"${fila.ingredientName}" es el nombre de un producto Y de una receta. Escribe Producto o Subreceta en la columna Tipo para decir cual.`,
      );
      continue;
    }

    if (!comoProducto && !comoSubreceta) {
      const queBuscaba =
        fila.tipo === "PRODUCTO" ? "producto" : fila.tipo === "SUBRECETA" ? "receta" : "producto ni receta";
      push(
        fila.excelRow,
        `No hay ningun ${queBuscaba} que se llame "${fila.ingredientName}". Los productos no se crean desde aqui: dalo de alta en Productos (o con su carga masiva) y vuelve a subir el archivo.`,
      );
      continue;
    }

    // La unidad tiene que medir lo mismo: un producto que se mide en KG no se captura en ML.
    const unidadDestino = (comoProducto ? comoProducto.baseUnit : comoSubreceta!.yieldUnit) as UnitValue;
    if (UNIT_META[fila.unit].type !== UNIT_META[unidadDestino].type) {
      const compatibles = UNITS.filter((u) => UNIT_META[u].type === UNIT_META[unidadDestino].type)
        .map((u) => UNIT_LABELS[u])
        .join(" o ");
      push(
        fila.excelRow,
        `"${fila.ingredientName}" no se puede capturar en ${UNIT_LABELS[fila.unit]}: ${
          comoProducto ? "ese producto se mide en" : "esa subreceta rinde en"
        } ${UNIT_LABELS[unidadDestino]}. Usa ${compatibles}.`,
      );
      continue;
    }

    if (comoSubreceta) {
      if (hariaCiclo(receta.id, comoSubreceta.id)) {
        push(
          fila.excelRow,
          `"${fila.ingredientName}" no puede ir dentro de "${fila.recipeName}": crearia una referencia circular de subrecetas.`,
        );
        continue;
      }
      const set = usa.get(receta.id) ?? new Set<string>();
      set.add(comoSubreceta.id);
      usa.set(receta.id, set);
    }

    const orden = ordenPorReceta.get(receta.id) ?? 0;
    ordenPorReceta.set(receta.id, orden + 1);
    porGuardar.push({
      recipeId: receta.id,
      productId: comoProducto ? comoProducto.id : null,
      subRecipeId: comoSubreceta ? comoSubreceta.id : null,
      quantity: fila.quantity,
      unit: fila.unit,
      sortOrder: orden,
    });
  }

  if (errores.length > 0) throw new ErroresDeIngredientes(errores);

  // Reemplaza los ingredientes de las recetas que trae el archivo, no los acumula. Subir el
  // mismo archivo dos veces tiene que dejar la receta igual, no con todo duplicado; y cuando se
  // corrige una cantidad, lo que manda es el archivo.
  const recetasTocadas = [...new Set(porGuardar.map((i) => i.recipeId))];
  await tx.recipeItem.deleteMany({ where: { recipeId: { in: recetasTocadas } } });
  await tx.recipeItem.createMany({ data: porGuardar });

  await tx.recipeActivity.createMany({
    data: recetasTocadas.map((recipeId) => ({
      organizationId,
      sucursalId: datos.sucursalId,
      recipeId,
      type: "ITEM_ADDED" as const,
      message: `Ingredientes cargados desde Excel (${porGuardar.filter((i) => i.recipeId === recipeId).length})`,
      createdByUserId: datos.userId,
    })),
  });

  return { ingredientesPuestos: porGuardar.length, recetasConIngredientes: recetasTocadas.length };
}
