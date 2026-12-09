"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { parseRecipesWorkbook, type RowError } from "@/lib/excel/import-recipes";
import { ponerIngredientes, ErroresDeIngredientes } from "@/lib/recipes/cargar-ingredientes";

export type ImportRecipesState = {
  errors?: RowError[];
  /** Un problema general (archivo ilegible, sin encabezados), no de una fila. */
  message?: string;
  result?: {
    platillosCreados: number;
    subrecetasCreadas: number;
    actualizadas: number;
    ingredientesPuestos: number;
    recetasConIngredientes: number;
    omitidas: { name: string; excelRow: number }[];
    categoriasNuevas: string[];
  };
};

/**
 * Carga masiva de recetas desde la plantilla de Excel: encabezados e ingredientes.
 *
 * Dos hojas. "Recetas" trae el encabezado de cada una -nombre, categoria, rendimiento, si se
 * vende y a cuanto- e "Ingredientes" trae lo que lleva cada una, a renglon por ingrediente.
 * La segunda es opcional: sin ella las recetas nacen vacias, como antes.
 *
 * Cuatro decisiones que conviene tener a la vista:
 *
 * - Es todo o nada, y ahora de verdad: las recetas Y sus ingredientes se escriben dentro de una
 *   sola transaccion. Si un ingrediente no se puede resolver, no queda ni medio recetario a
 *   medias. Antes de esto, validar los ingredientes exigia que las recetas ya existieran, y
 *   crearlas para luego fallar habria dejado basura que alguien tendria que borrar a mano.
 *
 * - Los ingredientes se resuelven POR NOMBRE contra los productos del negocio y contra las
 *   recetas -las que ya existian y las de este mismo archivo-, asi que el orden de las filas da
 *   igual: una receta puede usar como ingrediente a otra que viene veinte renglones mas abajo.
 *
 * - Aqui NO se crean productos. Una categoria que no existe se crea, porque es una etiqueta;
 *   un producto no, porque lleva unidad base, rendimiento y costo, y adivinarlos dejaria el
 *   catalogo lleno de productos en cero que costean recetas en cero sin que se note.
 *
 * - Un nombre de receta que ya existe no se pisa por omision. El archivo de un punto de venta
 *   trae precios viejos con frecuencia, y sobrescribir el menu entero sin que lo pidan seria
 *   irreversible.
 */
export async function importRecipes(
  _prevState: ImportRecipesState | undefined,
  formData: FormData,
): Promise<ImportRecipesState> {
  const user = await requireSucursalContext();

  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return { message: "Elige el archivo de Excel que quieres subir." };
  }
  if (file.size > 5 * 1024 * 1024) {
    return { message: "El archivo pesa mas de 5 MB. Si tienes miles de recetas, subelas en dos partes." };
  }

  const actualizarExistentes = formData.get("actualizarExistentes") === "on";

  let buffer: Buffer;
  try {
    buffer = Buffer.from(await file.arrayBuffer());
  } catch {
    return { message: "No se pudo leer el archivo. Vuelve a elegirlo e intenta de nuevo." };
  }

  const { rows, ingredientes, errors } = await parseRecipesWorkbook(buffer);
  if (errors.length > 0) return { errors };

  try {
    // --- Categorias: crear las que falten y quedarse con el mapa nombre -> id ---
    const nombresCategoria = [
      ...new Set(rows.map((r) => r.categoryName).filter((c): c is string => Boolean(c))),
    ];

    const categoriasPrevias = await prisma.recipeCategory.findMany({
      where: { organizationId: user.organizationId },
      select: { id: true, name: true },
    });
    const categoriaPorNombre = new Map(categoriasPrevias.map((c) => [c.name.toUpperCase(), c]));

    const categoriasNuevas = nombresCategoria.filter((n) => !categoriaPorNombre.has(n.toUpperCase()));
    if (categoriasNuevas.length > 0) {
      await prisma.recipeCategory.createMany({
        data: categoriasNuevas.map((name) => ({ organizationId: user.organizationId, name })),
        skipDuplicates: true,
      });
      const refrescadas = await prisma.recipeCategory.findMany({
        where: { organizationId: user.organizationId },
        select: { id: true, name: true },
      });
      categoriaPorNombre.clear();
      for (const c of refrescadas) categoriaPorNombre.set(c.name.toUpperCase(), c);
    }

    // --- Separar altas de las que ya existen ---
    // Incluye las archivadas a proposito: el nombre es unico por negocio aunque este archivada,
    // asi que dar de alta encima reventaria la carga entera con un error de base de datos.
    const existentes = await prisma.recipe.findMany({
      where: { organizationId: user.organizationId },
      select: { id: true, name: true, yieldUnit: true },
    });
    const existentePorNombre = new Map(existentes.map((r) => [r.name.toUpperCase(), r]));

    const omitidas: { name: string; excelRow: number }[] = [];
    const porCrear: ((typeof rows)[number] & { categoryId: string | null })[] = [];
    const porActualizar: { id: string; data: Record<string, unknown> }[] = [];

    for (const row of rows) {
      const categoryId = row.categoryName
        ? (categoriaPorNombre.get(row.categoryName.toUpperCase())?.id ?? null)
        : null;

      const existente = existentePorNombre.get(row.name.toUpperCase());
      if (existente) {
        if (!actualizarExistentes) {
          omitidas.push({ name: row.name, excelRow: row.excelRow });
          continue;
        }
        porActualizar.push({
          id: existente.id,
          data: {
            // Dejar la categoria vacia no desasigna la que ya tenia: una celda en blanco es
            // "no lo estoy tocando", no "quitaselo".
            ...(categoryId ? { categoryId } : {}),
            yieldQty: row.yieldQty,
            yieldUnit: row.yieldUnit,
            isMenuItem: row.isMenuItem,
            ...(row.sellingPrice !== null ? { sellingPrice: row.sellingPrice } : {}),
          },
        });
        continue;
      }
      porCrear.push({ ...row, categoryId });
    }

    // --- Todo lo que escribe va junto: o queda el recetario completo, o no queda nada ---
    const resultado = await prisma.$transaction(
      async (tx) => {
        if (porCrear.length > 0) {
          await tx.recipe.createMany({
            data: porCrear.map((r) => ({
              organizationId: user.organizationId,
              // Rastro de donde se capturo, no alcance: la receta se ve igual desde cualquier
              // sucursal del negocio.
              sucursalId: user.sucursalId,
              name: r.name,
              categoryId: r.categoryId,
              yieldQty: r.yieldQty,
              yieldUnit: r.yieldUnit,
              isMenuItem: r.isMenuItem,
              sellingPrice: r.sellingPrice,
            })),
          });

          // La bitacora se llena aparte porque createMany no devuelve los ids.
          const creadas = await tx.recipe.findMany({
            where: { organizationId: user.organizationId, name: { in: porCrear.map((r) => r.name) } },
            select: { id: true },
          });
          await tx.recipeActivity.createMany({
            data: creadas.map((r) => ({
              organizationId: user.organizationId,
              sucursalId: user.sucursalId,
              recipeId: r.id,
              type: "CREATED" as const,
              message: "Dada de alta en carga masiva de recetas",
              createdByUserId: user.id,
            })),
          });
        }

        for (const u of porActualizar) {
          await tx.recipe.update({ where: { id: u.id }, data: u.data });
        }

        if (ingredientes.length === 0) {
          return { ingredientesPuestos: 0, recetasConIngredientes: 0 };
        }
        return ponerIngredientes(tx, {
          organizationId: user.organizationId,
          sucursalId: user.sucursalId,
          userId: user.id,
          ingredientes,
        });
      },
      // Un recetario entero son varios createMany, no cientos de inserts sueltos, pero el
      // archivo puede traer miles de ingredientes y el limite de 5 segundos de Prisma se queda
      // corto. Con 5 MB de tope, dos minutos alcanzan de sobra.
      { timeout: 120_000, maxWait: 15_000 },
    );

    revalidatePath("/recipes");
    revalidatePath("/menu-engineering");
    revalidatePath("/dashboard");

    return {
      result: {
        platillosCreados: porCrear.filter((r) => r.isMenuItem).length,
        subrecetasCreadas: porCrear.filter((r) => !r.isMenuItem).length,
        actualizadas: porActualizar.length,
        ingredientesPuestos: resultado.ingredientesPuestos,
        recetasConIngredientes: resultado.recetasConIngredientes,
        omitidas,
        categoriasNuevas,
      },
    };
  } catch (error) {
    // Los errores de fila viajan como excepcion para que la transaccion se deshaga sola.
    if (error instanceof ErroresDeIngredientes) return { errors: error.errores };
    console.error("import-recipes error:", error);
    const detalle = error instanceof Error ? error.message : String(error);
    return { message: `No se pudo guardar la carga. El sistema reporto: ${detalle.slice(0, 300)}` };
  }
}
