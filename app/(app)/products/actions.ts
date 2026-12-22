"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import Decimal from "decimal.js";
import { prisma } from "@/lib/prisma";
import { costoDePartida } from "@/lib/products/costo-de-partida";
import { requireOrgSession } from "@/lib/tenant";
import {
  applyYieldFactor,
  computeUnitCost,
  UNIT_LABELS,
  UNIT_META,
  UNITS,
  type UnitValue,
} from "@/lib/units";
import { recalcProductCurrentCost, recalcProductCostsForYield } from "@/lib/costing";
import { candadoDeSucursal, caeEnPeriodoCerrado } from "@/lib/cierres";
import { Prisma } from "@/generated/prisma/client";

function parseUnit(value: FormDataEntryValue | null): UnitValue {
  if (typeof value === "string" && (UNITS as readonly string[]).includes(value)) {
    return value as UnitValue;
  }
  throw new Error("Unidad invalida.");
}

function parseYieldPercentage(value: FormDataEntryValue | null): Decimal {
  const raw = String(value ?? "100").trim();
  const pct = new Decimal(raw || "100");
  if (pct.lte(0) || pct.gt(100)) {
    throw new Error("El rendimiento debe ser mayor a 0% y hasta 100%.");
  }
  return pct;
}

/**
 * Una tasa de impuesto en por ciento. Se admite cualquier valor de 0 a 100 y no solo las tasas
 * de hoy: las tasas cambian por decreto y el catalogo no se puede quedar sin poder capturarlas.
 */
/**
 * Lo que se tecleo en "Costo de partida", listo para guardar.
 *
 * Un cero no es un costo, es un dato que falta: se trata igual que el campo vacio, para no
 * dejar el catalogo con un precio de cero que costea recetas en cero sin que nadie lo note.
 * El ajuste por merma lo hace `costoDePartida`, el mismo que usa la carga masiva.
 */
function parseCostoDePartida(
  value: FormDataEntryValue | null,
  yieldPercentage: Decimal,
): string | null {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  let bruto: Decimal;
  try {
    bruto = new Decimal(raw);
  } catch {
    throw new Error("El costo de partida no es un numero.");
  }
  if (!bruto.isFinite() || bruto.lt(0)) throw new Error("El costo de partida no puede ser negativo.");
  if (bruto.isZero()) return null;
  return costoDePartida(bruto, yieldPercentage);
}

function parseTaxRate(value: FormDataEntryValue | null, label: string): Decimal {
  const raw = String(value ?? "0").trim();
  const pct = new Decimal(raw || "0");
  if (pct.lt(0) || pct.gt(100)) {
    throw new Error(`La tasa de ${label} debe ir de 0% a 100%.`);
  }
  return pct;
}

function parseCategoryId(value: FormDataEntryValue | null): string | null {
  const raw = String(value ?? "").trim();
  return raw || null;
}

function parseSupplierId(value: FormDataEntryValue | null): string | null {
  const raw = String(value ?? "").trim();
  return raw || null;
}

/** El proveedor habitual tiene que ser de la misma organizacion; vacio es valido (sin proveedor). */
async function assertSupplierBelongsToOrg(organizationId: string, supplierId: string | null) {
  if (!supplierId) return;
  const supplier = await prisma.supplier.findFirst({ where: { id: supplierId, organizationId } });
  if (!supplier) throw new Error("Proveedor no encontrado.");
}

/**
 * Presentacion de compra fija opcional (ej. "Botella" = 750 ML). Si el usuario capturo
 * cualquiera de los dos campos, exige ambos completos y validos; si dejo ambos vacios,
 * el producto simplemente no usa esta funcion (se compra/cuenta directo en la unidad base).
 */
function parsePresentationUnit(formData: FormData): { label: string | null; qty: string | null } {
  const label = String(formData.get("presentationUnitLabel") ?? "").trim();
  const qtyRaw = String(formData.get("presentationUnitQty") ?? "").trim();

  if (!label && !qtyRaw) return { label: null, qty: null };

  if (!label) throw new Error("Indica el nombre de la presentacion de compra (ej. Botella).");
  const qty = new Decimal(qtyRaw || "0");
  if (qty.lte(0)) {
    throw new Error(`El contenido de "${label}" debe ser mayor a cero.`);
  }
  return { label, qty: qty.toString() };
}

/** Busca un producto con el mismo nombre (sin distinguir mayusculas/minusculas), activo o archivado. */
async function findDuplicateByName(organizationId: string, name: string, excludeProductId?: string) {
  return prisma.product.findFirst({
    where: {
      organizationId,
      name: { equals: name, mode: "insensitive" },
      ...(excludeProductId ? { id: { not: excludeProductId } } : {}),
    },
  });
}

function duplicateNameError(name: string, archivedAt: Date | null): string {
  if (archivedAt) {
    return `Ya existe un producto archivado llamado "${name}". Ve a Productos > Ver archivados para restaurarlo en vez de crear uno nuevo.`;
  }
  return `Ya existe un producto activo llamado "${name}".`;
}

/**
 * El tipo de gasto del concepto, validado y acotado a su categoria.
 *
 * Devuelve null cuando la categoria del producto no es de gasto, y a proposito: si alguien
 * mueve un concepto de "GASTOS DE OPERACION" a "ABARROTES", el tipo que traia deja de tener
 * sentido y arrastrarlo escondido es peor que perderlo.
 */
async function parseExpenseCategoryId(
  organizationId: string,
  categoryId: string | null,
  crudo: FormDataEntryValue | null,
): Promise<string | null> {
  const id = String(crudo ?? "").trim();
  if (!id) return null;
  if (!categoryId) return null;

  const categoria = await prisma.productCategory.findFirst({
    where: { id: categoryId, organizationId },
    select: { isExpense: true },
  });
  if (!categoria?.isExpense) return null;

  const tipo = await prisma.expenseCategory.findFirst({
    where: { id, organizationId },
    select: { id: true },
  });
  if (!tipo) throw new Error("Tipo de gasto no encontrado.");
  return tipo.id;
}

export async function createProduct(
  _prevState: { error?: string } | undefined,
  formData: FormData,
): Promise<{ error?: string }> {
  try {
    const user = await requireOrgSession();

    const name = String(formData.get("name") ?? "").trim();
    const categoryId = parseCategoryId(formData.get("categoryId"));
    const baseUnit = parseUnit(formData.get("baseUnit"));
    const yieldPercentage = parseYieldPercentage(formData.get("yieldPercentage"));
    const ivaRate = parseTaxRate(formData.get("ivaRate"), "IVA");
    const iepsRate = parseTaxRate(formData.get("iepsRate"), "IEPS");
    const presentation = parsePresentationUnit(formData);
    const defaultSupplierId = parseSupplierId(formData.get("defaultSupplierId"));
    const costoDePartida = parseCostoDePartida(formData.get("purchaseUnitCost"), yieldPercentage);

    if (!name) throw new Error("El nombre es obligatorio.");

    const duplicate = await findDuplicateByName(user.organizationId, name);
    if (duplicate) throw new Error(duplicateNameError(duplicate.name, duplicate.archivedAt));

    if (categoryId) {
      const category = await prisma.productCategory.findFirst({
        where: { id: categoryId, organizationId: user.organizationId },
      });
      if (!category) throw new Error("Categoria no encontrada.");
    }

    await assertSupplierBelongsToOrg(user.organizationId, defaultSupplierId);
    const expenseCategoryId = await parseExpenseCategoryId(
      user.organizationId,
      categoryId,
      formData.get("expenseCategoryId"),
    );

    await prisma.product.create({
      data: {
        organizationId: user.organizationId,
        name,
        categoryId,
        baseUnit,
        yieldPercentage: yieldPercentage.toString(),
        ivaRate: ivaRate.toString(),
        iepsRate: iepsRate.toString(),
        presentationUnitLabel: presentation.label,
        presentationUnitQty: presentation.qty,
        defaultSupplierId,
        expenseCategoryId,
        isProcessed: formData.get("isProcessed") === "on",
        ...(costoDePartida
          ? { currentUnitCost: costoDePartida, currentUnitCostUpdatedAt: new Date() }
          : {}),
      },
    });
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo crear el producto." };
  }

  revalidatePath("/products");
  redirect("/products");
}

export async function updateProduct(
  productId: string,
  _prevState: { error?: string } | undefined,
  formData: FormData,
): Promise<{ error?: string }> {
  try {
    const user = await requireOrgSession();

    const name = String(formData.get("name") ?? "").trim();
    const categoryId = parseCategoryId(formData.get("categoryId"));
    const baseUnit = parseUnit(formData.get("baseUnit"));
    const yieldPercentage = parseYieldPercentage(formData.get("yieldPercentage"));
    const ivaRate = parseTaxRate(formData.get("ivaRate"), "IVA");
    const iepsRate = parseTaxRate(formData.get("iepsRate"), "IEPS");
    const presentation = parsePresentationUnit(formData);
    const defaultSupplierId = parseSupplierId(formData.get("defaultSupplierId"));
    if (!name) throw new Error("El nombre es obligatorio.");

    const existing = await prisma.product.findFirst({
      where: { id: productId, organizationId: user.organizationId },
    });
    if (!existing) throw new Error("Producto no encontrado.");

    const duplicate = await findDuplicateByName(user.organizationId, name, productId);
    if (duplicate) throw new Error(duplicateNameError(duplicate.name, duplicate.archivedAt));

    if (categoryId) {
      const category = await prisma.productCategory.findFirst({
        where: { id: categoryId, organizationId: user.organizationId },
      });
      if (!category) throw new Error("Categoria no encontrada.");
    }

    await assertSupplierBelongsToOrg(user.organizationId, defaultSupplierId);
    const expenseCategoryId = await parseExpenseCategoryId(
      user.organizationId,
      categoryId,
      formData.get("expenseCategoryId"),
    );

    const baseUnitChanged = baseUnit !== existing.baseUnit;
    const yieldChanged = !yieldPercentage.equals(new Decimal(existing.yieldPercentage.toString()));

    if (baseUnitChanged) {
      const purchases = await prisma.purchase.findMany({ where: { productId } });
      const incompatiblePurchase = purchases.find(
        (p) => UNIT_META[p.presentationUnit as UnitValue].type !== UNIT_META[baseUnit].type,
      );
      if (incompatiblePurchase) {
        throw new Error(
          `No se puede cambiar la unidad base a ${UNIT_LABELS[baseUnit]}: hay compras registradas en ${UNIT_LABELS[incompatiblePurchase.presentationUnit as UnitValue]}, que no se puede convertir a ese tipo de unidad. Archiva el producto y crea uno nuevo si necesitas cambiar de masa a volumen (o viceversa).`,
        );
      }

      // Aqui el cierre se respeta RECHAZANDO, no saltandose las compras cerradas. Cambiar la
      // unidad base no es un ajuste fino como el rendimiento: es una conversion. Dejar una
      // compra vieja expresada en la unidad anterior no la deja desactualizada, la deja mal
      // --de kilos a gramos el costo se va por mil-- y un periodo cerrado con cifras mal es
      // peor que uno que cambio. Si de verdad hay que cambiar la unidad, se reabre el periodo.
      const cerradas = await Promise.all(
        [...new Set(purchases.map((p) => p.sucursalId))].map(async (sucursalId) => ({
          sucursalId,
          candado: await candadoDeSucursal(sucursalId),
        })),
      );
      const candadoPorSucursal = new Map(
        cerradas.filter((c) => c.candado).map((c) => [c.sucursalId, c.candado!]),
      );
      const enCerrado = purchases.find((p) =>
        caeEnPeriodoCerrado(p.purchaseDate, candadoPorSucursal.get(p.sucursalId) ?? null),
      );
      if (enCerrado) {
        throw new Error(
          "No se puede cambiar la unidad base: hay compras de este producto dentro de un " +
            "periodo ya cerrado, y cambiar la unidad les cambiaria el costo. Reabre el periodo " +
            "si de verdad hace falta.",
        );
      }

      // Todas las compras historicas quedaron expresadas en la unidad base anterior;
      // se recalculan contra la nueva para que el costo siga siendo correcto.
      await prisma.$transaction(
        purchases.map((p) => {
          const grossCost = computeUnitCost(
            p.totalPrice,
            p.presentationQty,
            p.presentationUnit as UnitValue,
            baseUnit,
          );
          const newCost = applyYieldFactor(grossCost, yieldPercentage);
          return prisma.purchase.update({
            where: { id: p.id },
            data: { computedUnitCost: newCost.toString() },
          });
        }),
      );

      // Los ingredientes de receta que usaban una unidad incompatible con la nueva unidad base
      // (ej. litros cuando el producto ahora es de masa) se reasignan a la nueva unidad base.
      const items = await prisma.recipeItem.findMany({ where: { productId } });
      const itemsToFix = items.filter(
        (item) => UNIT_META[item.unit as UnitValue].type !== UNIT_META[baseUnit].type,
      );
      if (itemsToFix.length) {
        await prisma.$transaction(
          itemsToFix.map((item) =>
            prisma.recipeItem.update({ where: { id: item.id }, data: { unit: baseUnit } }),
          ),
        );
      }
    }

    await prisma.product.update({
      where: { id: productId, organizationId: user.organizationId },
      data: {
        name,
        categoryId,
        baseUnit,
        yieldPercentage: yieldPercentage.toString(),
        ivaRate: ivaRate.toString(),
        iepsRate: iepsRate.toString(),
        presentationUnitLabel: presentation.label,
        presentationUnitQty: presentation.qty,
        defaultSupplierId,
        expenseCategoryId,
      },
    });

    // Cambiar el rendimiento cambia el costo por unidad aprovechable de todo el historial, y
    // con el, el de todas las recetas que usan este producto. Antes esto solo pasaba al cambiar
    // la unidad base, asi que corregir una merma no tenia ningun efecto en el costeo.
    if (baseUnitChanged || yieldChanged) {
      await recalcProductCostsForYield(productId, baseUnit, yieldPercentage);
    }
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo actualizar el producto." };
  }

  revalidatePath("/products");
  revalidatePath("/purchases");
  revalidatePath("/recipes");
  revalidatePath("/orders/new");
  redirect("/products");
}

export async function addProductPresentation(
  productId: string,
  _prevState: { error?: string } | undefined,
  formData: FormData,
): Promise<{ error?: string }> {
  try {
    const user = await requireOrgSession();

    const product = await prisma.product.findFirst({
      where: { id: productId, organizationId: user.organizationId },
    });
    if (!product) throw new Error("Producto no encontrado.");

    const label = String(formData.get("label") ?? "").trim();
    if (!label) throw new Error("Indica el nombre de la presentacion (ej. Lata 2.75kg).");

    const unit = parseUnit(formData.get("unit"));
    if (UNIT_META[unit].type !== UNIT_META[product.baseUnit as UnitValue].type) {
      throw new Error(
        `La unidad no es compatible con la unidad base del producto (${UNIT_LABELS[product.baseUnit as UnitValue]}).`,
      );
    }

    const qty = new Decimal(String(formData.get("quantity") ?? "0"));
    if (qty.lte(0)) throw new Error(`La cantidad de "${label}" debe ser mayor a cero.`);

    await prisma.productPresentation.create({
      data: {
        organizationId: user.organizationId,
        productId: product.id,
        label,
        quantity: qty.toString(),
        unit,
      },
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return { error: "Ya existe una presentacion con ese nombre para este producto." };
    }
    return { error: error instanceof Error ? error.message : "No se pudo agregar la presentacion." };
  }

  revalidatePath(`/products/${productId}/edit`);
  revalidatePath("/orders/new");
  revalidatePath("/purchases/new");
  revalidatePath("/inventory");
  return {};
}

export async function deleteProductPresentation(presentationId: string) {
  const user = await requireOrgSession();

  const presentation = await prisma.productPresentation.findFirst({
    where: { id: presentationId, organizationId: user.organizationId },
  });
  if (!presentation) throw new Error("Presentacion no encontrada.");

  await prisma.productPresentation.delete({ where: { id: presentation.id } });

  revalidatePath(`/products/${presentation.productId}/edit`);
  revalidatePath("/orders/new");
  revalidatePath("/purchases/new");
  revalidatePath("/inventory");
}

export async function archiveProduct(productId: string) {
  const user = await requireOrgSession();

  await prisma.product.update({
    where: { id: productId, organizationId: user.organizationId },
    data: { archivedAt: new Date() },
  });

  revalidatePath("/products");
}

export async function restoreProduct(productId: string) {
  const user = await requireOrgSession();

  await prisma.product.update({
    where: { id: productId, organizationId: user.organizationId },
    data: { archivedAt: null },
  });

  revalidatePath("/products");
}
