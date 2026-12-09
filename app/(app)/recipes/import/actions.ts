"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { parseRecipesWorkbook, type RowError } from "@/lib/excel/import-recipes";

export type ImportRecipesState = {
  errors?: RowError[];
  /** Un problema general (archivo ilegible, sin encabezados), no de una fila. */
  message?: string;
  result?: {
    platillosCreados: number;
    subrecetasCreadas: number;
    actualizadas: number;
    omitidas: { name: string; excelRow: number }[];
    categoriasNuevas: string[];
  };
};

/**
 * Carga masiva de recetas desde la plantilla de Excel: platillos y subrecetas juntos.
 *
 * Da de alta el ENCABEZADO de cada receta -nombre, categoria, rendimiento, si se vende y a
 * cuanto-, no sus ingredientes. Es el esqueleto del recetario; el costo llega despues, con los
 * ingredientes capturados o con Recetas > Cargar costos.
 *
 * Tres decisiones que conviene tener a la vista:
 *
 * - Es todo o nada en cuanto a errores de formato: una sola fila mal devuelve TODOS los errores
 *   juntos y no guarda nada, para corregir una vez y volver a subir el mismo archivo en vez de
 *   descubrir los problemas de uno en uno.
 *
 * - Da de alta en el negocio entero, porque desde diciembre de 2026 una receta es de la empresa
 *   y no de una sucursal. Subir el mismo archivo desde otra sucursal ya no crea nada: encuentra
 *   las que existen y, si se marca la casilla, nada mas las actualiza.
 *
 * - Un nombre que ya existe no se pisa por omision. El archivo de un punto de venta trae
 *   precios viejos con frecuencia, y sobrescribir el menu entero sin que lo pidan seria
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

  const { rows, errors } = await parseRecipesWorkbook(buffer);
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
      select: { id: true, name: true },
    });
    const existentePorNombre = new Map(existentes.map((r) => [r.name.toUpperCase(), r]));

    const omitidas: { name: string; excelRow: number }[] = [];
    const porCrear: {
      name: string;
      categoryId: string | null;
      yieldQty: string;
      yieldUnit: (typeof rows)[number]["yieldUnit"];
      isMenuItem: boolean;
      sellingPrice: string | null;
    }[] = [];
    const porActualizar: { id: string; data: Record<string, unknown> }[] = [];

    for (const row of rows) {
      const categoryId = row.categoryName
        ? (categoriaPorNombre.get(row.categoryName.toUpperCase())?.id ?? null)
        : null;

      const datos = {
        // Dejar la categoria vacia no desasigna la que ya tenia: una celda en blanco es "no lo
        // estoy tocando", no "quitaselo".
        ...(categoryId ? { categoryId } : {}),
        yieldQty: row.yieldQty,
        yieldUnit: row.yieldUnit,
        isMenuItem: row.isMenuItem,
        ...(row.sellingPrice !== null ? { sellingPrice: row.sellingPrice } : {}),
      };

      const existente = existentePorNombre.get(row.name.toUpperCase());
      if (existente) {
        if (!actualizarExistentes) {
          omitidas.push({ name: row.name, excelRow: row.excelRow });
          continue;
        }
        porActualizar.push({ id: existente.id, data: datos });
        continue;
      }

      porCrear.push({
        name: row.name,
        categoryId,
        yieldQty: row.yieldQty,
        yieldUnit: row.yieldUnit,
        isMenuItem: row.isMenuItem,
        sellingPrice: row.sellingPrice,
      });
    }

    if (porCrear.length > 0) {
      await prisma.recipe.createMany({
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

      // La bitacora de cada receta se llena aparte porque createMany no devuelve los ids.
      const creadas = await prisma.recipe.findMany({
        where: { organizationId: user.organizationId, name: { in: porCrear.map((r) => r.name) } },
        select: { id: true },
      });
      await prisma.recipeActivity.createMany({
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

    // En lotes, para no abrir una transaccion larguisima con cientos de recetas.
    const TAMANO_LOTE = 25;
    for (let i = 0; i < porActualizar.length; i += TAMANO_LOTE) {
      const lote = porActualizar.slice(i, i + TAMANO_LOTE);
      await prisma.$transaction(
        lote.map((u) => prisma.recipe.update({ where: { id: u.id }, data: u.data })),
      );
    }

    revalidatePath("/recipes");
    revalidatePath("/menu-engineering");
    revalidatePath("/dashboard");

    return {
      result: {
        platillosCreados: porCrear.filter((r) => r.isMenuItem).length,
        subrecetasCreadas: porCrear.filter((r) => !r.isMenuItem).length,
        actualizadas: porActualizar.length,
        omitidas,
        categoriasNuevas,
      },
    };
  } catch (error) {
    // Sin esto, cualquier fallo de base de datos tumbaba la pantalla sin decir nada.
    console.error("import-recipes error:", error);
    const detalle = error instanceof Error ? error.message : String(error);
    return { message: `No se pudo guardar la carga. El sistema reporto: ${detalle.slice(0, 300)}` };
  }
}
