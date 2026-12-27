"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import Decimal from "decimal.js";
import sharp from "sharp";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { UNITS, UNIT_LABELS, UNIT_META, type UnitValue } from "@/lib/units";
import { loadOrgRecipeGraph } from "@/lib/costing";
import { logRecipeActivity, describeQuantity } from "@/lib/recipe-activity";
import { formatMoney } from "@/lib/format";
import { almacenesDelNegocio } from "@/lib/almacenes/captura";
import { almacenesVisibles } from "@/lib/almacenes/permiso";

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
    // Vacio = sin almacen, o sea el por omision de cada sucursal. El campo solo se pinta cuando
    // el negocio tiene almacenes, asi que en los demas llega vacio y no cambia nada.
    const warehouseId = String(formData.get("warehouseId") ?? "").trim() || null;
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
      include: { category: { select: { name: true } }, warehouse: { select: { name: true } } },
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

    // El almacen del PLU es del negocio, no de una sucursal: la receta tampoco lo es. Se
    // valida contra los que esta persona tiene marcados, no contra todos los del negocio:
    // mandar un PLU a la panaderia decide de donde se descuenta cada vez que se vende.
    let warehouseName: string | null = null;
    if (warehouseId) {
      const permitidos = await almacenesDelNegocio(
        user.organizationId,
        undefined,
        almacenesVisibles(user),
      );
      const warehouse = permitidos.find((a) => a.id === warehouseId);
      if (!warehouse) throw new Error("Ese almacen no existe, esta inactivo o no lo tienes asignado.");
      warehouseName = warehouse.nombre;
    }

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
    if (recipe.warehouseId !== warehouseId) {
      // Se anota en la bitacora porque es el cambio menos obvio de esta pantalla: manda sobre
      // de donde se descuenta TODO lo que se venda de aqui en adelante.
      changes.push(
        `el almacen de ${recipe.warehouse?.name ?? "sin almacen"} a ${warehouseName ?? "sin almacen"}`,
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
        warehouseId,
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

/* ------------------------------------------------------------------------------------------ *
 * Guardar los cambios de la receta en un solo golpe
 *
 * Antes cada ingrediente se aplicaba solo: al soltar el boton de Agregar, o la ✕, el cambio ya
 * estaba en la base y ya habia movido el descuento de inventario y el costo de TODAS las ventas
 * pasadas de ese platillo. No habia donde arrepentirse, y una receta a medio capturar valia como
 * receta buena mientras se terminaba.
 *
 * Ahora los cambios se juntan en la pantalla y llegan aqui todos juntos, dentro de una sola
 * transaccion: o entran todos o no entra ninguno. Eso es lo que hace posible avisar ANTES de
 * guardar que el platillo ya tiene ventas registradas.
 * ------------------------------------------------------------------------------------------ */

export type RenglonPendiente = {
  componentType: "product" | "subrecipe";
  /** productId o subRecipeId, segun componentType. */
  refId: string;
  quantity: string;
  unit: UnitValue;
};

export type CambiosDeReceta = {
  agregar: RenglonPendiente[];
  /** Ids de RecipeItem a quitar. */
  quitar: string[];
};

/**
 * ¿Algun ingrediente nuevo cerraria un circulo de subrecetas? Se comprueba sobre como quedaria
 * la receta DESPUES de todo el borrador, no sobre como esta hoy: ahora los cambios llegan
 * juntos, y dos que por separado son inocentes pueden cerrar el circulo entre los dos.
 */
function buscarCirculo(
  recipeId: string,
  graph: Awaited<ReturnType<typeof loadOrgRecipeGraph>>,
  quitarIds: Set<string>,
  subrecetasNuevas: string[],
): string | null {
  const hijos = new Map<string, string[]>();
  for (const [id, nodo] of graph.recipes) {
    hijos.set(
      id,
      nodo.items
        .filter((item) => item.subRecipeId && !quitarIds.has(item.id))
        .map((item) => item.subRecipeId as string),
    );
  }

  const alcanza = (desde: string, meta: string): boolean => {
    if (desde === meta) return true;
    const vistos = new Set<string>();
    const pila = [desde];
    while (pila.length > 0) {
      const actual = pila.pop() as string;
      if (actual === meta) return true;
      if (vistos.has(actual)) continue;
      vistos.add(actual);
      for (const hijo of hijos.get(actual) ?? []) pila.push(hijo);
    }
    return false;
  };

  for (const subId of subrecetasNuevas) {
    if (alcanza(subId, recipeId)) return subId;
    // Se cuelga la arista antes de revisar la siguiente, para cachar tambien el circulo que
    // solo se cierra entre dos ingredientes nuevos.
    hijos.set(recipeId, [...(hijos.get(recipeId) ?? []), subId]);
  }
  return null;
}

/**
 * Ventas ya registradas que dependen de esta receta: las del platillo mismo y las de cualquier
 * platillo que la lleve como subreceta, por hondo que este. Son las que van a cambiar de
 * descuento de inventario y de costo teorico en cuanto se guarde.
 *
 * Se cuenta en TODO el negocio, no solo en la sucursal donde se esta parado: el catalogo de
 * recetas es del negocio y tocarlo aqui mueve los numeros de las demas sucursales tambien.
 */
export async function ventasQueDependenDeLaReceta(recipeId: string): Promise<{
  hay: boolean;
  renglones: number;
  unidades: number;
  desde: string | null;
  hasta: string | null;
  sucursales: number;
  /** Nombres de los platillos con venta, el de mas venta primero. A lo mas 5. */
  platillos: string[];
  /** Hay ventas que no son del platillo mismo sino de otro que lo lleva como subreceta. */
  porSubreceta: boolean;
  /**
   * Cuantas ventas cayeron en cada dia. Con esto la pantalla puede decir, antes de guardar,
   * cuantas se van a recalcular y cuantas se quedan como estan segun la fecha que se elija.
   */
  fechas: { fecha: string; renglones: number }[];
}> {
  const user = await requireSucursalContext();

  const graph = await loadOrgRecipeGraph(user.organizationId, user.sucursalId);

  // De abajo hacia arriba: quien me contiene, y quien contiene a ese.
  const padres = new Map<string, string[]>();
  for (const [id, nodo] of graph.recipes) {
    for (const item of nodo.items) {
      if (!item.subRecipeId) continue;
      padres.set(item.subRecipeId, [...(padres.get(item.subRecipeId) ?? []), id]);
    }
  }

  const afectadas = new Set<string>([recipeId]);
  const pila = [recipeId];
  while (pila.length > 0) {
    const actual = pila.pop() as string;
    for (const padre of padres.get(actual) ?? []) {
      if (afectadas.has(padre)) continue;
      afectadas.add(padre);
      pila.push(padre);
    }
  }

  const ids = [...afectadas];

  const [resumen, porRenglon, porDia] = await Promise.all([
    prisma.dailySale.aggregate({
      where: { organizationId: user.organizationId, recipeId: { in: ids } },
      _count: { _all: true },
      _sum: { quantitySold: true },
      _min: { date: true },
      _max: { date: true },
    }),
    prisma.dailySale.groupBy({
      by: ["recipeId", "sucursalId"],
      where: { organizationId: user.organizationId, recipeId: { in: ids } },
      _sum: { quantitySold: true },
    }),
    prisma.dailySale.groupBy({
      by: ["date"],
      where: { organizationId: user.organizationId, recipeId: { in: ids } },
      _count: { _all: true },
      orderBy: { date: "asc" },
    }),
  ]);

  const unidadesPorReceta = new Map<string, number>();
  const sucursales = new Set<string>();
  for (const fila of porRenglon) {
    sucursales.add(fila.sucursalId);
    const previo = unidadesPorReceta.get(fila.recipeId) ?? 0;
    unidadesPorReceta.set(fila.recipeId, previo + Number(fila._sum.quantitySold ?? 0));
  }

  const platillos = [...unidadesPorReceta.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([id]) => graph.recipes.get(id)?.name ?? "platillo sin nombre");

  const aIso = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

  return {
    hay: resumen._count._all > 0,
    renglones: resumen._count._all,
    unidades: Number(resumen._sum.quantitySold ?? 0),
    desde: aIso(resumen._min.date),
    hasta: aIso(resumen._max.date),
    sucursales: sucursales.size,
    platillos,
    porSubreceta: [...unidadesPorReceta.keys()].some((id) => id !== recipeId),
    fechas: porDia.map((d) => ({
      fecha: d.date.toISOString().slice(0, 10),
      renglones: d._count._all,
    })),
  };
}

export async function guardarCambiosDeReceta(
  recipeId: string,
  cambios: CambiosDeReceta,
  /**
   * Desde que dia manda la receta nueva, en YYYY-MM-DD. Lo anterior a esa fecha se sigue
   * calculando con la receta de antes, porque aqui se guarda una foto de como estaba.
   *
   * null = recalcular todo el historial, que es lo que Fondo hizo siempre: sin foto, cada
   * pantalla vuelve a calcular el pasado con la receta de hoy.
   */
  recalcularDesde: string | null = null,
): Promise<{ error?: string; guardados?: number }> {
  try {
    const user = await requireSucursalContext();

    const recipe = await prisma.recipe.findFirst({
      where: { id: recipeId, organizationId: user.organizationId },
    });
    if (!recipe) throw new Error("Receta no encontrada.");

    const quitarIds = [...new Set(cambios.quitar)];
    if (quitarIds.length === 0 && cambios.agregar.length === 0) return { guardados: 0 };

    // --- Se valida TODO antes de escribir nada -------------------------------------------

    const porQuitar = await prisma.recipeItem.findMany({
      where: { id: { in: quitarIds }, recipeId: recipe.id },
      include: { product: true, subRecipe: true },
    });
    if (porQuitar.length !== quitarIds.length) {
      throw new Error(
        "Alguno de los ingredientes que quieres quitar ya no esta en la receta. Recarga la pantalla y vuelve a intentarlo.",
      );
    }

    let fechaFoto: Date | null = null;
    if (recalcularDesde) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(recalcularDesde)) throw new Error("Fecha invalida.");
      fechaFoto = new Date(`${recalcularDesde}T00:00:00.000Z`);
      if (Number.isNaN(fechaFoto.getTime())) throw new Error("Fecha invalida.");
    }

    const quitarSet = new Set(quitarIds);
    const itemsActuales = await prisma.recipeItem.findMany({
      where: { recipeId: recipe.id },
      // La unidad base del producto se copia a la foto: si manana cambia, convertir la cantidad
      // vieja con la unidad nueva daria un consumo que nunca ocurrio.
      include: { product: { select: { baseUnit: true } } },
    });

    type Plan = {
      itemIdAActualizar: string | null;
      data: { productId?: string; subRecipeId?: string; quantity: string; unit: UnitValue };
      mensaje: string;
    };
    const plan: Plan[] = [];
    const subrecetasNuevas: string[] = [];

    // Si llegara dos veces el mismo ingrediente, gana la ultima captura. Sin esto se crearian
    // dos renglones del mismo producto en la receta.
    const agregarUnicos = [
      ...new Map(
        cambios.agregar.map((r) => [`${r.componentType}:${r.refId}`, r] as const),
      ).values(),
    ];

    for (const renglon of agregarUnicos) {
      const quantity = new Decimal(renglon.quantity);
      if (!quantity.isFinite() || quantity.lte(0)) {
        throw new Error("La cantidad debe ser mayor a cero.");
      }
      if (!(UNITS as readonly string[]).includes(renglon.unit)) {
        throw new Error("Unidad invalida.");
      }

      if (renglon.componentType === "product") {
        const product = await prisma.product.findFirst({
          where: { id: renglon.refId, organizationId: user.organizationId },
        });
        if (!product) throw new Error("Producto no encontrado.");
        assertUnidadCompatible(renglon.unit, product.baseUnit as UnitValue, product.name, "producto");

        // Capturar de nuevo un ingrediente que ya estaba es como se edita una cantidad: pisa el
        // renglon en vez de duplicarlo. Si ademas se marco para quitar, gana la captura nueva.
        const existente = itemsActuales.find((i) => i.productId === product.id);
        if (existente) quitarSet.delete(existente.id);

        plan.push({
          itemIdAActualizar: existente?.id ?? null,
          data: { productId: product.id, quantity: quantity.toString(), unit: renglon.unit },
          mensaje: existente
            ? `Se cambio "${product.name}" de ${describeQuantity(existente.quantity, existente.unit as UnitValue)} a ${describeQuantity(quantity, renglon.unit)}`
            : `Se agrego "${product.name}" (${quantity.toString()} ${UNIT_LABELS[renglon.unit]})`,
        });
      } else {
        const subRecipe = await prisma.recipe.findFirst({
          where: { id: renglon.refId, organizationId: user.organizationId },
        });
        if (!subRecipe) throw new Error("Subreceta no encontrada.");
        assertUnidadCompatible(renglon.unit, subRecipe.yieldUnit as UnitValue, subRecipe.name, "subreceta");

        const existente = itemsActuales.find((i) => i.subRecipeId === subRecipe.id);
        if (existente) quitarSet.delete(existente.id);
        if (!existente) subrecetasNuevas.push(subRecipe.id);

        plan.push({
          itemIdAActualizar: existente?.id ?? null,
          data: { subRecipeId: subRecipe.id, quantity: quantity.toString(), unit: renglon.unit },
          mensaje: existente
            ? `Se cambio la subreceta "${subRecipe.name}" de ${describeQuantity(existente.quantity, existente.unit as UnitValue)} a ${describeQuantity(quantity, renglon.unit)}`
            : `Se agrego la subreceta "${subRecipe.name}" (${quantity.toString()} ${UNIT_LABELS[renglon.unit]})`,
        });
      }
    }

    if (subrecetasNuevas.length > 0) {
      const graph = await loadOrgRecipeGraph(user.organizationId, user.sucursalId);
      const culpable = buscarCirculo(recipe.id, graph, quitarSet, subrecetasNuevas);
      if (culpable) {
        const nombre = graph.recipes.get(culpable)?.name ?? "esa subreceta";
        throw new Error(
          `No se puede agregar "${nombre}": crearia una referencia circular de subrecetas.`,
        );
      }
    }

    // --- Recien ahora se escribe, y todo junto --------------------------------------------

    const bitacora: { type: "ITEM_ADDED" | "ITEM_REMOVED"; message: string }[] = [];

    await prisma.$transaction(async (tx) => {
      // La foto va PRIMERO y dentro de la misma transaccion: retrata la receta como esta antes
      // de tocarla. Si se tomara despues, retrataria la receta nueva y el pasado se moveria
      // igual, que es justo lo que se quiere evitar.
      if (fechaFoto) {
        await tx.recipeSnapshot.create({
          data: {
            organizationId: user.organizationId,
            recipeId: recipe.id,
            vigenteHasta: fechaFoto,
            items: itemsActuales.map((item) => ({
              productId: item.productId,
              subRecipeId: item.subRecipeId,
              quantity: item.quantity.toString(),
              unit: item.unit,
              baseUnit: item.product?.baseUnit ?? null,
            })),
            createdByUserId: user.id,
          },
        });
      }

      for (const item of porQuitar) {
        if (!quitarSet.has(item.id)) continue; // lo rescato una captura nueva
        await tx.recipeItem.delete({ where: { id: item.id } });
        const label = item.product?.name ?? item.subRecipe?.name ?? "ingrediente";
        const kind = item.subRecipeId ? "la subreceta " : "";
        bitacora.push({
          type: "ITEM_REMOVED",
          message: `Se quito ${kind}"${label}" (${item.quantity.toString()} ${UNIT_LABELS[item.unit as UnitValue]})`,
        });
      }

      for (const paso of plan) {
        if (paso.itemIdAActualizar) {
          await tx.recipeItem.update({
            where: { id: paso.itemIdAActualizar },
            data: { quantity: paso.data.quantity, unit: paso.data.unit },
          });
        } else {
          await tx.recipeItem.create({ data: { recipeId: recipe.id, ...paso.data } });
        }
        bitacora.push({ type: "ITEM_ADDED", message: paso.mensaje });
      }

      // La bitacora va DENTRO de la transaccion a proposito: si algo truena, tampoco quedan
      // apuntados cambios que nunca ocurrieron.
      if (bitacora.length > 0) {
        await tx.recipeActivity.createMany({
          data: bitacora.map((entrada) => ({
            organizationId: user.organizationId,
            sucursalId: user.sucursalId,
            recipeId: recipe.id,
            type: entrada.type,
            message: entrada.message,
            createdByUserId: user.id,
          })),
        });
      }
    });

    revalidatePath(`/recipes/${recipeId}`);
    revalidatePath(`/recipes/${recipeId}/activity`);
    return { guardados: bitacora.length };
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : "No se pudieron guardar los cambios.",
    };
  }
}
