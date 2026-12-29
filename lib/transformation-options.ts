import Decimal from "decimal.js";
import { prisma } from "@/lib/prisma";
import { loadOrgRecipeGraph, getRecipeCost } from "@/lib/costing";
import { costoActualPorUnidad } from "@/lib/transformaciones/mezclas";
import type { Cliente } from "@/lib/gente/sucursal";
import { UNIT_LABELS, removeYieldFactor, type UnitValue } from "@/lib/units";
import type { TransformationProduct } from "@/lib/transformations";

export type { TransformationProduct };

/**
 * Catalogo para la pantalla de transformaciones: cualquier producto puede entrar y cualquiera
 * puede salir.
 *
 * Eso es deliberado. Antes la receta de la porcion decidia de que producto tenia que salir, y
 * eso obligaba a limpiar antes de porcionar aunque ese dia se hubiera porcionado el crudo
 * directo. Aqui se elige en el momento: de CAMARON o de CAMARON LIMPIO, segun lo que se haya
 * hecho de verdad.
 */
export async function loadTransformationProducts(
  organizationId: string,
  sucursalId: string,
): Promise<TransformationProduct[]> {
  const products = await prisma.product.findMany({
    where: { organizationId, archivedAt: null },
    orderBy: { name: "asc" },
    include: {
      extrasRecipe: { select: { id: true, name: true } },
      category: { select: { name: true, isTransformable: true } },
    },
  });

  // El costo de los agregados se saca de las recetas, no se captura a mano: si sube la bolsa,
  // la siguiente transformacion ya lo trae.
  const necesitaGrafo = products.some((p) => p.extrasRecipeId);
  const graph = necesitaGrafo ? await loadOrgRecipeGraph(organizationId, sucursalId) : null;

  function extraCost(recipeId: string | null): Decimal {
    if (!recipeId || !graph) return new Decimal(0);
    const recipe = graph.recipes.get(recipeId);
    if (!recipe || recipe.yieldQty.isZero()) return new Decimal(0);
    try {
      return getRecipeCost(recipeId, graph).dividedBy(recipe.yieldQty);
    } catch {
      return new Decimal(0);
    }
  }

  return products.map((product) => ({
    id: product.id,
    name: product.name,
    baseUnit: product.baseUnit as UnitValue,
    baseUnitLabel: UNIT_LABELS[product.baseUnit as UnitValue],
    isProcessed: product.isProcessed,
    isTransformable: product.category?.isTransformable ?? false,
    categoryName: product.category?.name ?? null,
    currentUnitCost: product.currentUnitCost.toString(),
    grossUnitCost: removeYieldFactor(
      product.currentUnitCost.toString(),
      product.yieldPercentage.toString(),
    ).toString(),
    yieldPercentage: product.yieldPercentage.toString(),
    portionQty: product.portionQty ? product.portionQty.toString() : null,
    portionUnit: product.portionUnit ? (product.portionUnit as UnitValue) : null,
    defaultSourceProductId: product.defaultSourceProductId,
    extraCostPerUnit: extraCost(product.extrasRecipeId).toDecimalPlaces(6).toString(),
    extrasRecipeName: product.extrasRecipe?.name ?? null,
  }));
}

/**
 * Las mezclas que pueden ENTRAR a una transformacion: las subrecetas del negocio.
 *
 * Solo entran, nunca salen. De una transformacion salen porciones, y una porcion es un
 * producto con su existencia propia; dejar salir una subreceta abriria la puerta a producir una
 * mezcla desde el porcionador, que es justo lo que el modulo de Produccion ya hace y mejor.
 *
 * `costoActual` es lo que cuesta HOY una unidad de esa mezcla, con sus ingredientes a precio de
 * hoy y resolviendo las subrecetas anidadas (PREPARADO GRINGA lleva PREPARADO PETROLEO, que
 * lleva JUGO DE LIMON). Es una estimacion para la pantalla: el costo que se congela al guardar
 * lo decide `planDeMezcla`, porque depende de cuanta mezcla ya estaba hecha.
 */
export type MezclaDeTransformacion = {
  id: string;
  name: string;
  baseUnit: UnitValue;
  baseUnitLabel: string;
  costoActual: string;
  /** Null cuando la receta no rinde nada o le falta precio a un ingrediente. */
  costeable: boolean;
};

export async function loadTransformationMezclas(
  organizationId: string,
  sucursalId: string,
  cliente: Cliente = prisma,
): Promise<MezclaDeTransformacion[]> {
  const [recetas, graph] = await Promise.all([
    cliente.recipe.findMany({
      where: { organizationId, isMenuItem: false, archivedAt: null },
      select: { id: true, name: true, yieldUnit: true },
      orderBy: { name: "asc" },
    }),
    loadOrgRecipeGraph(organizationId, sucursalId, undefined, cliente),
  ]);

  return recetas.map((r) => {
    const costo = costoActualPorUnidad(r.id, graph);
    return {
      id: r.id,
      name: r.name,
      baseUnit: r.yieldUnit as UnitValue,
      baseUnitLabel: UNIT_LABELS[r.yieldUnit as UnitValue],
      costoActual: (costo ?? new Decimal(0)).toDecimalPlaces(6).toString(),
      costeable: costo !== null,
    };
  });
}
