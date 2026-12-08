"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import Decimal from "decimal.js";
import sharp from "sharp";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { UNITS, UNIT_LABELS, UNIT_META, type UnitValue } from "@/lib/units";
import { loadOrgRecipeGraph, wouldCreateCycle } from "@/lib/costing";
import { logRecipeActivity, describeQuantity } from "@/lib/recipe-activity";
import { formatMoney } from "@/lib/format";

function parseUnit(value: FormDataEntryValue | null): UnitValue {
  if (typeof value === "string" && (UNITS as readonly string[]).includes(value)) {
    return value as UnitValue;
  }
  throw new Error("Unidad invalida.");
}

const ALLOWED_PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_PHOTO_SIZE = 4 * 1024 * 1024;

function assertUnidadCompatible(
  unit: UnitValue,
  unidadDestino: UnitValue,
  nombre: string,
  queEs: "producto" | "subreceta",
) {
  if (UNIT_META[unit].type === UNIT_META[unidadDestino].type) return;

  const compatibles = UNITS.filter(
    (u) => UNIT_META[u].type === UNIT_META[unidadDestino].type,
  ).map((u) => UNIT_LABELS[u]);

  throw new Error(
    `No se puede agregar "${nombre}" en ${UNIT_LABELS[unit]}: ${
      queEs === "producto" ? "ese producto se mide en" : "esa subreceta rinde en"
    } ${UNIT_LABELS[unidadDestino]}. Captura la cantidad en ${compatibles.join(" o ")}.`,
  );
}

export async function createRecipe(
  _prevState: { error?: string } | undefined,
  formData: FormData,
): Promise<{ error?: string }> {
  let recipeId: string;
  try {
    const user = await requireSucursalContext();

    const name = String(formData.get("name") ?? "").trim();
    const categoryId = String(formData.get("categoryId") ?? "").trim() || null;
    const yieldQty = new Decimal(String(formData.get("yieldQty") ?? "0"));
    const yieldUnit = parseUnit(formData.get("yieldUnit"));
    const isMenuItem = formData.get("isMenuItem") === "on";
    const isPortion = formData.get("isPortion") === "on";
    const sellingPriceRaw = String(formData.get("sellingPrice") ?? "").trim();

    if (!name) throw new Error("El nombre es obligatorio.");
    if (yieldQty.lte(0)) throw new Error("El rendimiento debe ser mayor a cero.");

    const duplicate = await prisma.recipe.findFirst({
      where: { organizationId: user.organizationId, name: { equals: name, mode: "insensitive" } },
    });
    if (duplicate) {
      throw new Error(
        duplicate.archivedAt
          ? `Ya existe una receta archivada llamada "${duplicate.name}".`
          : `Ya existe una receta llamada "${duplicate.name}".`,
      );
    }

    if (categoryId) {
      const category = await prisma.recipeCategory.findFirst({
        where: { id: categoryId, organizationId: user.organizationId },
      });
      if (!category) throw new Error("Categoria no encontrada.");
    }

    const recipe = await prisma.recipe.create({
      data: {
        organizationId: user.organizationId,
        sucursalId: user.sucursalId,
        name,
        categoryId,
        yieldQty: yieldQty.toString(),
        yieldUnit,
        isMenuItem,
        isPortion,
        sellingPrice: sellingPriceRaw ? new Decimal(sellingPriceRaw).toString() : null,
      },
    });

    await logRecipeActivity({
      organizationId: user.organizationId,
      sucursalId: user.sucursalId,
      recipeId: recipe.id,
      type: "CREATED",
      message: `Receta creada`,
      createdByUserId: user.id,
    });

    recipeId = recipe.id;
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo crear la receta." };
  }

  revalidatePath("/recipes");
  redirect(`/recipes/${recipeId}`);
}

export async function addRecipeItem(
  recipeId: string,
  _prevState: { error?: string } | undefined,
  formData: FormData,
): Promise<{ error?: string }> {
  try {
    const user = await requireSucursalContext();

    const componentType = String(formData.get("componentType") ?? "");
    const quantity = new Decimal(String(formData.get("quantity") ?? "0"));
    const unit = parseUnit(formData.get("unit"));

    if (quantity.lte(0)) throw new Error("La cantidad debe ser mayor a cero.");

    const recipe = await prisma.recipe.findFirst({
      where: { id: recipeId, organizationId: user.organizationId },
    });
    if (!recipe) throw new Error("Receta no encontrada.");

    if (componentType === "product") {
      const productId = String(formData.get("productId") ?? "");
      const product = await prisma.product.findFirst({
        where: { id: productId, organizationId: user.organizationId },
      });
      if (!product) throw new Error("Producto no encontrado.");

      assertUnidadCompatible(unit, product.baseUnit as UnitValue, product.name, "producto");

      // Si el producto ya esta en la receta, se sobrescribe cantidad/unidad del renglon existente
      // en vez de crear un duplicado.
      const existingItem = await prisma.recipeItem.findFirst({
        where: { recipeId: recipe.id, productId: product.id },
      });
      if (existingItem) {
        await prisma.recipeItem.update({
          where: { id: existingItem.id },
          data: { quantity: quantity.toString(), unit },
        });
      } else {
        await prisma.recipeItem.create({
          data: { recipeId: recipe.id, productId: product.id, quantity: quantity.toString(), unit },
        });
      }

      await logRecipeActivity({
        organizationId: user.organizationId,
        sucursalId: user.sucursalId,
        recipeId: recipe.id,
        type: "ITEM_ADDED",
        message: existingItem
          ? `Se cambio "${product.name}" de ${describeQuantity(existingItem.quantity, existingItem.unit as UnitValue)} a ${describeQuantity(quantity, unit)}`
          : `Se agrego "${product.name}" (${quantity.toString()} ${UNIT_LABELS[unit]})`,
        createdByUserId: user.id,
      });
    } else if (componentType === "subrecipe") {
      const subRecipeId = String(formData.get("subRecipeId") ?? "");
      const subRecipe = await prisma.recipe.findFirst({
        where: { id: subRecipeId, organizationId: user.organizationId },
      });
      if (!subRecipe) throw new Error("Subreceta no encontrada.");

      assertUnidadCompatible(unit, subRecipe.yieldUnit as UnitValue, subRecipe.name, "subreceta");

      const graph = await loadOrgRecipeGraph(user.organizationId, user.sucursalId);
      if (wouldCreateCycle(recipe.id, subRecipe.id, graph)) {
        throw new Error(
          `No se puede agregar "${subRecipe.name}": crearia una referencia circular de subrecetas.`,
        );
      }

      const existingSubItem = await prisma.recipeItem.findFirst({
        where: { recipeId: recipe.id, subRecipeId: subRecipe.id },
      });
      if (existingSubItem) {
        await prisma.recipeItem.update({
          where: { id: existingSubItem.id },
          data: { quantity: quantity.toString(), unit },
        });
      } else {
        await prisma.recipeItem.create({
          data: { recipeId: recipe.id, subRecipeId: subRecipe.id, quantity: quantity.toString(), unit },
        });
      }

      await logRecipeActivity({
        organizationId: user.organizationId,
        sucursalId: user.sucursalId,
        recipeId: recipe.id,
        type: "ITEM_ADDED",
        message: existingSubItem
          ? `Se cambio la subreceta "${subRecipe.name}" de ${describeQuantity(existingSubItem.quantity, existingSubItem.unit as UnitValue)} a ${describeQuantity(quantity, unit)}`
          : `Se agrego la subreceta "${subRecipe.name}" (${quantity.toString()} ${UNIT_LABELS[unit]})`,
        createdByUserId: user.id,
      });
    } else {
      throw new Error("Tipo de ingrediente invalido.");
    }

    revalidatePath(`/recipes/${recipeId}`);
    revalidatePath(`/recipes/${recipeId}/activity`);
    return {};
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Error al agregar el ingrediente." };
  }
}

export async function removeRecipeItem(recipeId: string, itemId: string) {
  const user = await requireSucursalContext();

  const recipe = await prisma.recipe.findFirst({
    where: { id: recipeId, organizationId: user.organizationId },
  });
  if (!recipe) throw new Error("Receta no encontrada.");

  const item = await prisma.recipeItem.findFirst({
    where: { id: itemId, recipeId: recipe.id },
    include: { product: true, subRecipe: true },
  });
  if (!item) throw new Error("Ingrediente no encontrado.");

  await prisma.recipeItem.delete({ where: { id: item.id } });

  const label = item.product?.name ?? item.subRecipe?.name ?? "ingrediente";
  const kind = item.subRecipeId ? "la subreceta " : "";
  await logRecipeActivity({
    organizationId: user.organizationId,
    sucursalId: user.sucursalId,
    recipeId: recipe.id,
    type: "ITEM_REMOVED",
    message: `Se quito ${kind}"${label}" (${item.quantity.toString()} ${UNIT_LABELS[item.unit as UnitValue]})`,
    createdByUserId: user.id,
  });

  revalidatePath(`/recipes/${recipeId}`);
  revalidatePath(`/recipes/${recipeId}/activity`);
}

export async function updateRecipeDetails(
  recipeId: string,
  _prevState: { error?: string } | undefined,
  formData: FormData,
): Promise<{ error?: string }> {
  try {
    const user = await requireSucursalContext();

    const name = String(formData.get("name") ?? "").trim();
    const yieldQty = new Decimal(String(formData.get("yieldQty") ?? "0"));
    const yieldUnit = parseUnit(formData.get("yieldUnit"));
    const categoryId = String(formData.get("categoryId") ?? "").trim() || null;
    const manualCostRaw = String(formData.get("manualCost") ?? "").trim();
    let manualCost: Decimal | null = null;
    if (manualCostRaw !== "") {
      manualCost = new Decimal(manualCostRaw.replace(/[$,\s]/g, ""));
      if (!manualCost.isFinite()) throw new Error("El costo capturado no es un numero.");
      if (manualCost.lt(0)) throw new Error("El costo capturado no puede ser negativo.");
    }

    if (!name) throw new Error("El nombre es obligatorio.");
    if (yieldQty.lte(0)) throw new Error("El rendimiento debe ser mayor a cero.");

    const recipe = await prisma.recipe.findFirst({
      where: { id: recipeId, organizationId: user.organizationId },
      include: { category: { select: { name: true } } },
    });
    if (!recipe) throw new Error("Receta no encontrada.");

    let categoryName: string | null = null;
    if (categoryId) {
      const category = await prisma.recipeCategory.findFirst({
        where: { id: categoryId, organizationId: user.organizationId },
        select: { name: true },
      });
      if (!category) throw new Error("Categoria no encontrada.");
      categoryName = category.name;
    }

    const duplicate = await prisma.recipe.findFirst({
      where: {
        organizationId: user.organizationId,
        name: { equals: name, mode: "insensitive" },
        id: { not: recipeId },
      },
    });
    if (duplicate) throw new Error(`Ya existe otra receta llamada "${duplicate.name}".`);

    const changes: string[] = [];
    if (recipe.name !== name) changes.push(`el nombre de "${recipe.name}" a "${name}"`);
    if (!recipe.yieldQty.equals(yieldQty) || recipe.yieldUnit !== yieldUnit) {
      changes.push(
        `el rendimiento de ${recipe.yieldQty.toString()} ${UNIT_LABELS[recipe.yieldUnit as UnitValue]} a ${yieldQty.toString()} ${UNIT_LABELS[yieldUnit]}`,
      );
    }
    if (recipe.categoryId !== categoryId) {
      changes.push(
        `la categoria de ${recipe.category?.name ?? "sin categoria"} a ${categoryName ?? "sin categoria"}`,
      );
    }
    const manualAntes = recipe.manualCost === null ? null : new Decimal(recipe.manualCost);
    const manualCambio =
      manualAntes === null || manualCost === null
        ? manualAntes !== manualCost
        : !manualAntes.equals(manualCost);
    if (manualCambio) {
      changes.push(
        `el costo capturado de ${manualAntes === null ? "sin capturar" : formatMoney(manualAntes.toNumber())} a ${manualCost === null ? "sin capturar" : formatMoney(manualCost.toNumber())}`,
      );
    }

    await prisma.recipe.update({
      where: { id: recipeId },
      data: {
        name,
        yieldQty: yieldQty.toString(),
        yieldUnit,
        categoryId,
        manualCost: manualCost === null ? null : manualCost.toString(),
      },
    });

    // Pasar el rendimiento a otro tipo de unidad (de piezas a litros) deja colgadas a las
    // recetas que ya usaban esta como ingrediente: su cantidad quedo capturada en una unidad
    // que ya no se puede convertir. Eso no tronaba aqui, tronaba despues al costear, y hasta
    // tumbaba la lista de Recetas. Se reacomodan igual que ya se hace al cambiarle la unidad
    // base a un producto.
    if (UNIT_META[recipe.yieldUnit as UnitValue].type !== UNIT_META[yieldUnit].type) {
      const usos = await prisma.recipeItem.findMany({
        where: { subRecipeId: recipeId },
        include: { recipe: { select: { id: true, name: true } } },
      });
      const aCorregir = usos.filter(
        (item) => UNIT_META[item.unit as UnitValue].type !== UNIT_META[yieldUnit].type,
      );

      if (aCorregir.length > 0) {
        await prisma.recipeItem.updateMany({
          where: { id: { in: aCorregir.map((i) => i.id) } },
          data: { unit: yieldUnit },
        });

        const nombres = [...new Set(aCorregir.map((i) => i.recipe.name))];
        changes.push(
          `y con eso quedaron en ${UNIT_LABELS[yieldUnit]} los ${aCorregir.length} renglones que la usaban (${nombres.slice(0, 5).join(", ")}${nombres.length > 5 ? "..." : ""}): revisa que las cantidades sigan teniendo sentido`,
        );
      }
    }

    if (changes.length > 0) {
      await logRecipeActivity({
        organizationId: user.organizationId,
        sucursalId: user.sucursalId,
        recipeId,
        type: "UPDATED",
        message: `Se actualizo ${changes.join(" y ")}`,
        createdByUserId: user.id,
      });
    }
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo actualizar la receta." };
  }

  revalidatePath(`/recipes/${recipeId}`);
  revalidatePath(`/recipes/${recipeId}/activity`);
  revalidatePath("/recipes");
  return {};
}

/** Cambia el tipo de la receta entre Subreceta y PLU (platillo de menu vendible). */
export async function updateRecipeType(recipeId: string, isMenuItem: boolean): Promise<void> {
  const user = await requireSucursalContext();

  const recipe = await prisma.recipe.findFirst({
    where: { id: recipeId, organizationId: user.organizationId },
  });
  if (!recipe) throw new Error("Receta no encontrada.");

  if (recipe.isMenuItem !== isMenuItem) {
    await prisma.recipe.update({ where: { id: recipeId }, data: { isMenuItem } });
    await logRecipeActivity({
      organizationId: user.organizationId,
      sucursalId: user.sucursalId,
      recipeId,
      type: "UPDATED",
      message: `Se cambio el tipo de receta de ${recipe.isMenuItem ? "PLU" : "Subreceta"} a ${isMenuItem ? "PLU" : "Subreceta"}`,
      createdByUserId: user.id,
    });
  }

  revalidatePath("/recipes");
  revalidatePath(`/recipes/${recipeId}`);
  revalidatePath(`/recipes/${recipeId}/activity`);
}

export async function updateRecipeInstructions(recipeId: string, formData: FormData) {
  const user = await requireSucursalContext();

  const instructions = String(formData.get("instructions") ?? "").trim();

  await prisma.recipe.update({
    where: { id: recipeId, organizationId: user.organizationId },
    data: { instructions: instructions || null },
  });

  revalidatePath(`/recipes/${recipeId}`);
}

export async function updateRecipeStoreDescription(recipeId: string, formData: FormData) {
  const user = await requireSucursalContext();

  const storeDescription = String(formData.get("storeDescription") ?? "").trim();

  await prisma.recipe.update({
    where: { id: recipeId, organizationId: user.organizationId },
    data: { storeDescription: storeDescription || null },
  });

  revalidatePath(`/recipes/${recipeId}`);
}

export async function archiveRecipe(recipeId: string) {
  const user = await requireSucursalContext();

  await prisma.recipe.update({
    where: { id: recipeId, organizationId: user.organizationId },
    data: { archivedAt: new Date() },
  });

  await logRecipeActivity({
    organizationId: user.organizationId,
    sucursalId: user.sucursalId,
    recipeId,
    type: "ARCHIVED",
    message: "Receta archivada",
    createdByUserId: user.id,
  });

  revalidatePath("/recipes");
  redirect("/recipes");
}

export async function restoreRecipe(recipeId: string) {
  const user = await requireSucursalContext();

  await prisma.recipe.update({
    where: { id: recipeId, organizationId: user.organizationId },
    data: { archivedAt: null },
  });

  await logRecipeActivity({
    organizationId: user.organizationId,
    sucursalId: user.sucursalId,
    recipeId,
    type: "UNARCHIVED",
    message: "Receta activada de nuevo",
    createdByUserId: user.id,
  });

  revalidatePath("/recipes");
}

export async function updateRecipePhoto(
  recipeId: string,
  _prevState: { error?: string } | undefined,
  formData: FormData,
): Promise<{ error?: string }> {
  try {
    const user = await requireSucursalContext();

    const recipe = await prisma.recipe.findFirst({
      where: { id: recipeId, organizationId: user.organizationId },
    });
    if (!recipe) throw new Error("Receta no encontrada.");

    const file = formData.get("photo");
    if (!(file instanceof File) || file.size === 0) throw new Error("Selecciona una imagen.");
    if (!ALLOWED_PHOTO_TYPES.includes(file.type)) {
      throw new Error("La imagen debe ser JPG, PNG o WEBP.");
    }
    if (file.size > MAX_PHOTO_SIZE) {
      throw new Error("La imagen no debe pesar mas de 4MB.");
    }

    const original = Buffer.from(await file.arrayBuffer());
    // Se normaliza siempre a JPEG (y se corrige la rotacion segun EXIF): el exportador de PDF
    // (pdfkit) solo sabe leer JPEG/PNG, asi que una foto WEBP guardada tal cual rompe ese export.
    const buffer = await sharp(original).rotate().jpeg({ quality: 85 }).toBuffer();

    await prisma.recipe.update({
      where: { id: recipe.id },
      data: { photo: buffer, photoMimeType: "image/jpeg" },
    });
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo guardar la foto." };
  }

  revalidatePath(`/recipes/${recipeId}`);
  return {};
}

export async function removeRecipePhoto(recipeId: string) {
  const user = await requireSucursalContext();

  await prisma.recipe.update({
    where: { id: recipeId, organizationId: user.organizationId },
    data: { photo: null, photoMimeType: null },
  });

  revalidatePath(`/recipes/${recipeId}`);
}
