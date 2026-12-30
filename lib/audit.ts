import Decimal from "decimal.js";
import { prisma } from "@/lib/prisma";
import {
  loadOrgRecipeGraph,
  getRecipeCost,
  getRecipeUsagePerUnit,
  getSucursalProductCosts,
  type RecipeGraph,
  type RecipeUsage,
} from "@/lib/costing";
import { convertQty, UNIT_LABELS, type UnitValue } from "@/lib/units";
import {
  cajonDelConteo,
  cajonesDeLectura,
  dondeElAlmacen,
  dondeElAlmacenDe,
} from "@/lib/almacenes/lectura";
import { sumVarianceAmounts } from "@/lib/audit-filters";
import type { Cliente } from "@/lib/gente/sucursal";
import { sinIva } from "@/lib/taxes";
import { formatRequisicionFolio } from "@/lib/requisitions/folio";
import { origenDe, SELECT_ORIGEN } from "@/lib/transformaciones/origen";

export { filterAuditRows, sumVarianceAmounts, type AuditRowFilters } from "@/lib/audit-filters";

export type ItemType = "product" | "subrecipe";

export type AuditRow = {
  itemId: string;
  itemType: ItemType;
  name: string;
  categoryName: string | null;
  /** Grupo de costo al que pertenece su categoria: la columna del Estado de Resultados. */
  costGroupName: string | null;
  unitLabel: string;
  /** Costo unitario con el que se valua: el mismo con el que se calcula la variacion en pesos. */
  unitCost: number;
  presentationUnitLabel: string | null;
  presentationUnitQty: number | null;
  initialQty: number;
  purchasesQty: number;
  /**
   * Lo que entro regalado por el proveedor.
   *
   * Columna propia y no sumada a `purchasesQty`: el teorico seria el mismo, pero la pantalla
   * diria "Compras" de mercancia que nadie compro, y la primera pregunta de quien cuadra el
   * inventario seria "yo no compre esto". Ver el modelo Bonificacion.
   */
  bonificacionesQty: number;
  /** Lo que salio devuelto al proveedor con una nota de credito. */
  devolucionesQty: number;
  producedQty: number;
  wasteQty: number;
  productionConsumedQty: number;
  salesQty: number;
  requisicionesInQty: number;
  requisicionesOutQty: number;
  /** Lo que gano por salir de una transformacion (camaron limpio, porciones). */
  transformedInQty: number;
  /** Lo que perdio por entrar a una transformacion (el camaron crudo que se limpio). */
  transformedOutQty: number;
  theoreticalFinalQty: number;
  actualFinalQty: number | null;
  varianceQty: number | null;
  variancePct: number | null;
  varianceAmount: number | null;
  previousVarianceQty: number | null;
  comment: string | null;
};

export type AuditResult = {
  initialDateLabel: string;
  finalDateLabel: string | null;
  finalCountId: string | null;
  rows: AuditRow[];
  totalShortageAmount: number;
  totalSurplusAmount: number;
  /**
   * Venta del periodo, sin IVA. Es el denominador con el que se lee la variacion: un faltante
   * de $48,000 no significa lo mismo en un mes de $300,000 que en uno de $1,200,000. Va sin IVA
   * porque la variacion esta valuada al costo, que tambien es neto; dividir un costo neto entre
   * una venta con IVA baja el porcentaje por una razon que no tiene nada que ver con el almacen.
   */
  salesTotal: number;
};

function toDecimalMap(entries: { key: string; quantity: Decimal | number }[]): Map<string, Decimal> {
  const map = new Map<string, Decimal>();
  for (const entry of entries) {
    const value = new Decimal(entry.quantity);
    map.set(entry.key, (map.get(entry.key) ?? new Decimal(0)).plus(value));
  }
  return map;
}

function mergeInto(target: Map<string, Decimal>, source: Map<string, Decimal>, factor: Decimal) {
  for (const [key, value] of source) {
    target.set(key, (target.get(key) ?? new Decimal(0)).plus(value.times(factor)));
  }
}

/**
 * La fecha del movimiento decide con que version de la receta se descuenta. Sin ella, corregir
 * una receta movia el consumo de meses ya cerrados. Ver itemsEnFecha en lib/costing.ts.
 */
function safeUsage(recipeId: string, graph: RecipeGraph, fecha?: Date | null): RecipeUsage | null {
  try {
    return getRecipeUsagePerUnit(recipeId, graph, fecha);
  } catch {
    return null;
  }
}

/**
 * Reconciliacion teorica de inventario, en cantidades (no dinero), para productos Y subrecetas:
 * inicial (ultimo conteo) + compras (solo productos, leidas unicamente de Compras) + produccion
 * (solo subrecetas) - mermas (solo productos) - consumo por produccion de otras subrecetas
 * - consumo por ventas = teorico. Si se da un conteo final, se compara contra lo realmente
 * contado. Las entradas por pedido no se suman aparte: recibir un pedido ya registra la compra.
 */
export async function computeInventoryAudit(
  organizationId: string,
  sucursalId: string,
  initialCountId: string,
  finalCountId: string | null,
  options: { includePreviousVariance?: boolean } = {},
  /**
   * El cliente de base de datos. Se recibe de afuera para que una prueba pueda pasar el de su
   * propia transaccion y cuadrar un conteo que acaba de escribir.
   */
  cliente: Cliente = prisma,
): Promise<AuditResult> {
  const { includePreviousVariance = true } = options;
  const [initialCount, finalCount] = await Promise.all([
    cliente.inventoryCount.findFirst({
      where: { id: initialCountId, sucursalId },
      include: { items: true },
    }),
    finalCountId
      ? cliente.inventoryCount.findFirst({
          where: { id: finalCountId, sucursalId },
          include: { items: true },
        })
      : Promise.resolve(null),
  ]);
  if (!initialCount) throw new Error("Conteo inicial no encontrado.");

  // Cuadrar un conteo contra los movimientos de OTRO almacen no da una variacion, da basura: la
  // hoja de la barra contra lo que gasto la cocina. Los dos conteos tienen que ser del mismo
  // almacen y los movimientos se recortan a ese almacen.
  if (finalCount && finalCount.warehouseId !== initialCount.warehouseId) {
    throw new Error(
      "Los dos conteos son de almacenes distintos. La auditoria compara un almacen contra si mismo: escoge dos conteos del mismo.",
    );
  }

  const sucursal = await cliente.sucursal.findUniqueOrThrow({
    where: { id: sucursalId },
    select: { defaultWarehouseId: true },
  });
  const almacen = cajonDelConteo(sucursal.defaultWarehouseId, initialCount.warehouseId);
  const deEsteAlmacen = dondeElAlmacen(almacen);

  const rangeStart = initialCount.date;
  const rangeEnd = finalCount?.date ?? null;
  const dateFilter = rangeEnd ? { gt: rangeStart, lte: rangeEnd } : { gt: rangeStart };

  const [
    products,
    subRecipes,
    purchases,
    bonificaciones,
    devoluciones,
    wasteEntries,
    productionEntries,
    sales,
    requisicionesOut,
    requisicionesIn,
    transformaciones,
    graph,
    comments,
    organization,
  ] = await Promise.all([
    cliente.product.findMany({
      // El mismo universo que puede contarse en Conteos (ver app/(app)/inventory/[countId]),
      // porque esta pantalla compara justo contra ese conteo. Un producto de categoria de gasto
      // --nomina, renta, luz, comisiones bancarias-- no es una existencia: su compra se va
      // completa a Gastos, nadie lo inventaria, y aqui salia como un renglon en ceros que no se
      // puede cuadrar nunca. Son 154 productos en cinco negocios, ninguno con un solo renglon
      // de conteo en toda la base.
      where: {
        organizationId,
        archivedAt: null,
        OR: [
          // Sin categoria se cuenta: no hay forma de saber que no se inventaria.
          { categoryId: null },
          { category: { isInventoriable: true, isExpense: false } },
        ],
      },
      orderBy: { name: "asc" },
      include: { category: { include: { costGroup: true } } },
    }),
    cliente.recipe.findMany({
      where: { organizationId, archivedAt: null, isMenuItem: false },
      orderBy: { name: "asc" },
      include: { category: { include: { costGroup: true } } },
    }),
    cliente.purchase.findMany({
      where: { sucursalId, purchaseDate: dateFilter, AND: [deEsteAlmacen] },
      select: { productId: true, presentationQty: true, presentationUnit: true },
    }),
    // Lo bonificado entro al almacen igual que una compra, asi que el teorico tiene que
    // contarlo: sin esto, la mercancia regalada aparece en el conteo final como un sobrante
    // que nadie puede explicar y se lee como un error de captura.
    cliente.bonificacion.findMany({
      where: { sucursalId, date: dateFilter, AND: [deEsteAlmacen] },
      select: { productId: true, presentationQty: true, presentationUnit: true },
    }),
    // Lo devuelto al proveedor SALE del inventario, que es la mitad de lo que una nota de
    // credito significa. Solo las DEVOLUCION: un DESCUENTO no regresa mercancia --el proveedor
    // nada mas factura de menos-- y restarlo aqui dejaria el inventario corto, que la
    // Auditoria leeria como merma que nadie se robo.
    //
    // El almacen vive en el RENGLON y no en la nota, por la misma razon que en las compras: un
    // mismo papel puede devolver el refresco de la barra y la harina de la panaderia.
    cliente.notaDeCreditoItem.findMany({
      where: {
        nota: { sucursalId, date: dateFilter, tipo: "DEVOLUCION" },
        productId: { not: null },
        AND: [deEsteAlmacen],
      },
      select: { productId: true, presentationQty: true, presentationUnit: true },
    }),
    cliente.wasteEntry.findMany({
      where: { sucursalId, date: dateFilter, AND: [deEsteAlmacen] },
      select: { productId: true, subRecipeId: true, quantity: true, unit: true },
    }),
    cliente.productionEntry.findMany({
      where: { sucursalId, date: dateFilter, AND: [deEsteAlmacen] },
      // La fecha entra al select para descontar con la receta que estaba vigente ESE dia.
      select: { subRecipeId: true, quantity: true, date: true },
    }),
    cliente.dailySale.findMany({
      // El almacen viene congelado en la venta y no se le pregunta a la receta: leerlo al vuelo
      // reescribia el pasado. Ver DailySale.warehouseId.
      where: { sucursalId, date: dateFilter, AND: [deEsteAlmacen] },
      select: { recipeId: true, quantitySold: true, unitPrice: true, date: true },
    }),
    cliente.requisicionItem.findMany({
      where: {
        requisicion: { fromSucursalId: sucursalId, date: dateFilter },
        AND: [deEsteAlmacen],
      },
      select: { productId: true, subRecipeId: true, quantity: true, unit: true },
    }),
    cliente.requisicionItem.findMany({
      where: {
        requisicion: { toSucursalId: sucursalId, date: dateFilter },
        // El que recibe cuadra contra su almacen de DESTINO.
        AND: [dondeElAlmacen(almacen, "destWarehouseId")],
      },
      select: { productId: true, destSubRecipeId: true, quantity: true, unit: true },
    }),
    // Lo que entro a una transformacion sale del inventario, y lo que salio entra. Sin esto,
    // limpiar camaron se veia como un faltante y el limpio como un sobrante salido de la nada.
    cliente.portioningEntry.findMany({
      where: { sucursalId, date: dateFilter, AND: [deEsteAlmacen] },
      select: {
        productId: true,
        subRecipeId: true,
        initialQty: true,
        outputProductId: true,
        outputQty: true,
        outputs: { select: { productId: true, qty: true } },
      },
    }),
    loadOrgRecipeGraph(organizationId, sucursalId, { conHistorial: true }, cliente),
    finalCountId
      ? cliente.auditComment.findMany({ where: { sucursalId, finalCountId } })
      : Promise.resolve([]),
    cliente.organization.findUniqueOrThrow({
      where: { id: organizationId },
      select: { salesIvaRate: true },
    }),
  ]);

  const productCosts = await getSucursalProductCosts(
    sucursalId,
    products.map((p) => p.id),
    null,
    cliente,
  );
  const baseUnitByProductId = new Map(products.map((p) => [p.id, p.baseUnit as UnitValue]));
  const baseUnitBySubRecipeId = new Map(subRecipes.map((r) => [r.id, r.yieldUnit as UnitValue]));

  // Lo que cada producto perdio por entrar a una transformacion, y lo que gano por salir de una.
  const transformadoEntraPorProductId = new Map<string, Decimal>();
  const transformadoSalePorProductId = new Map<string, Decimal>();
  // Y lo mismo para las mezclas: desde diciembre de 2026 una subreceta tambien puede entrar a
  // una transformacion. Lo que se produjo al vuelo para cubrirla ya viene contado por el camino
  // normal de las producciones -es un ProductionEntry de verdad- asi que aqui solo se resta lo
  // consumido; sumarlo otra vez dejaria la mezcla con existencia inventada.
  const transformadoEntraPorSubRecipeId = new Map<string, Decimal>();
  for (const evento of transformaciones) {
    if (evento.subRecipeId) {
      const consumido =
        transformadoEntraPorSubRecipeId.get(evento.subRecipeId) ?? new Decimal(0);
      transformadoEntraPorSubRecipeId.set(evento.subRecipeId, consumido.plus(evento.initialQty));
    } else if (evento.productId) {
      const consumido = transformadoEntraPorProductId.get(evento.productId) ?? new Decimal(0);
      transformadoEntraPorProductId.set(evento.productId, consumido.plus(evento.initialQty));
    }

    if (evento.outputs.length > 0) {
      for (const salida of evento.outputs) {
        if (!salida.productId) continue;
        const actual = transformadoSalePorProductId.get(salida.productId) ?? new Decimal(0);
        transformadoSalePorProductId.set(salida.productId, actual.plus(salida.qty ?? 0));
      }
    } else if (evento.outputProductId && evento.outputQty) {
      // Limpiezas viejas, de antes de que la salida se guardara como renglon.
      const actual = transformadoSalePorProductId.get(evento.outputProductId) ?? new Decimal(0);
      transformadoSalePorProductId.set(evento.outputProductId, actual.plus(evento.outputQty));
    }
  }

  const commentByKey = new Map(comments.map((c) => [c.productId ?? c.subRecipeId ?? "", c.comment]));
  const costMemo = new Map<string, Decimal>();

  const initialByKey = toDecimalMap(
    initialCount.items.map((i) => ({
      key: i.productId ?? i.subRecipeId ?? "",
      quantity: i.quantity,
    })).filter((e) => e.key),
  );
  const finalByKey = finalCount
    ? toDecimalMap(
        finalCount.items.map((i) => ({
          key: i.productId ?? i.subRecipeId ?? "",
          quantity: i.quantity,
        })).filter((e) => e.key),
      )
    : null;

  // Las entradas salen de Compras y nada mas. Recibir un pedido registra la compra en la misma
  // transaccion que lo marca como recibido (ver registerPurchase), asi que leer tambien los
  // renglones del pedido contaba la misma mercancia dos veces: inflaba las entradas, inflaba el
  // teorico y marcaba faltantes que no existian. Un pedido recibido nunca ha podido existir sin
  // su compra, y si la compra se elimina, su entrada tampoco debe contar.
  const purchasesByProductId = new Map<string, Decimal>();
  for (const purchase of purchases) {
    const baseUnit = baseUnitByProductId.get(purchase.productId);
    if (!baseUnit) continue;
    let qtyInBase: Decimal;
    try {
      qtyInBase = convertQty(purchase.presentationQty, purchase.presentationUnit as UnitValue, baseUnit);
    } catch {
      continue;
    }
    purchasesByProductId.set(
      purchase.productId,
      (purchasesByProductId.get(purchase.productId) ?? new Decimal(0)).plus(qtyInBase),
    );
  }
  const bonificacionesByProductId = new Map<string, Decimal>();
  for (const bono of bonificaciones) {
    const baseUnit = baseUnitByProductId.get(bono.productId);
    if (!baseUnit) continue;
    let qtyInBase: Decimal;
    try {
      qtyInBase = convertQty(bono.presentationQty, bono.presentationUnit as UnitValue, baseUnit);
    } catch {
      continue;
    }
    bonificacionesByProductId.set(
      bono.productId,
      (bonificacionesByProductId.get(bono.productId) ?? new Decimal(0)).plus(qtyInBase),
    );
  }
  // Lo devuelto al proveedor. Mismo camino que una bonificacion, al reves: aquella suma.
  const devolucionesByProductId = new Map<string, Decimal>();
  for (const renglon of devoluciones) {
    if (!renglon.productId || renglon.presentationQty === null || !renglon.presentationUnit) {
      continue;
    }
    const baseUnit = baseUnitByProductId.get(renglon.productId);
    if (!baseUnit) continue;
    let qtyInBase: Decimal;
    try {
      qtyInBase = convertQty(
        renglon.presentationQty,
        renglon.presentationUnit as UnitValue,
        baseUnit,
      );
    } catch {
      continue;
    }
    devolucionesByProductId.set(
      renglon.productId,
      (devolucionesByProductId.get(renglon.productId) ?? new Decimal(0)).plus(qtyInBase),
    );
  }

  const wasteByProductId = new Map<string, Decimal>();
  const wasteBySubRecipeId = new Map<string, Decimal>();
  for (const entry of wasteEntries) {
    // Un PLU (platillo de menu) mermado no tiene fila propia en este reporte (nunca se cuenta
    // como inventario, igual que sus ventas), asi que su merma se descarta aqui silenciosamente:
    // baseUnitBySubRecipeId solo contiene subrecetas (isMenuItem=false).
    if (entry.productId) {
      const baseUnit = baseUnitByProductId.get(entry.productId);
      if (!baseUnit) continue;
      let qtyInBase: Decimal;
      try {
        qtyInBase = convertQty(entry.quantity, entry.unit as UnitValue, baseUnit);
      } catch {
        continue;
      }
      wasteByProductId.set(entry.productId, (wasteByProductId.get(entry.productId) ?? new Decimal(0)).plus(qtyInBase));
    } else if (entry.subRecipeId) {
      const baseUnit = baseUnitBySubRecipeId.get(entry.subRecipeId);
      if (!baseUnit) continue;
      let qtyInBase: Decimal;
      try {
        qtyInBase = convertQty(entry.quantity, entry.unit as UnitValue, baseUnit);
      } catch {
        continue;
      }
      wasteBySubRecipeId.set(
        entry.subRecipeId,
        (wasteBySubRecipeId.get(entry.subRecipeId) ?? new Decimal(0)).plus(qtyInBase),
      );
    }
  }
  const requisicionesOutByProductId = new Map<string, Decimal>();
  const requisicionesOutBySubRecipeId = new Map<string, Decimal>();
  for (const item of requisicionesOut) {
    const key = item.productId ?? item.subRecipeId;
    const baseUnit = item.productId
      ? baseUnitByProductId.get(item.productId)
      : item.subRecipeId
        ? baseUnitBySubRecipeId.get(item.subRecipeId)
        : undefined;
    if (!key || !baseUnit) continue;
    let qtyInBase: Decimal;
    try {
      qtyInBase = convertQty(item.quantity, item.unit as UnitValue, baseUnit);
    } catch {
      continue;
    }
    const target = item.productId ? requisicionesOutByProductId : requisicionesOutBySubRecipeId;
    target.set(key, (target.get(key) ?? new Decimal(0)).plus(qtyInBase));
  }
  const requisicionesInByProductId = new Map<string, Decimal>();
  const requisicionesInBySubRecipeId = new Map<string, Decimal>();
  for (const item of requisicionesIn) {
    const key = item.productId ?? item.destSubRecipeId;
    const baseUnit = item.productId
      ? baseUnitByProductId.get(item.productId)
      : item.destSubRecipeId
        ? baseUnitBySubRecipeId.get(item.destSubRecipeId)
        : undefined;
    if (!key || !baseUnit) continue;
    let qtyInBase: Decimal;
    try {
      qtyInBase = convertQty(item.quantity, item.unit as UnitValue, baseUnit);
    } catch {
      continue;
    }
    const target = item.productId ? requisicionesInByProductId : requisicionesInBySubRecipeId;
    target.set(key, (target.get(key) ?? new Decimal(0)).plus(qtyInBase));
  }
  const producedBySubRecipeId = toDecimalMap(
    productionEntries.map((i) => ({ key: i.subRecipeId, quantity: i.quantity })),
  );

  const productionConsumedByProductId = new Map<string, Decimal>();
  const productionConsumedBySubRecipeId = new Map<string, Decimal>();
  for (const entry of productionEntries) {
    const usage = safeUsage(entry.subRecipeId, graph, entry.date);
    if (!usage) continue;
    const qty = new Decimal(entry.quantity);
    mergeInto(productionConsumedByProductId, usage.products, qty);
    mergeInto(productionConsumedBySubRecipeId, usage.subRecipes, qty);
  }

  const salesConsumedByProductId = new Map<string, Decimal>();
  const salesConsumedBySubRecipeId = new Map<string, Decimal>();
  for (const sale of sales) {
    const usage = safeUsage(sale.recipeId, graph, sale.date);
    if (!usage) continue;
    const qty = new Decimal(sale.quantitySold);
    mergeInto(salesConsumedByProductId, usage.products, qty);
    mergeInto(salesConsumedBySubRecipeId, usage.subRecipes, qty);
  }

  const productRows: AuditRow[] = products.map((product) => {
    const initialQty = initialByKey.get(product.id) ?? new Decimal(0);
    const purchasesQty = purchasesByProductId.get(product.id) ?? new Decimal(0);
    const bonificacionesQty = bonificacionesByProductId.get(product.id) ?? new Decimal(0);
    const devolucionesQty = devolucionesByProductId.get(product.id) ?? new Decimal(0);
    const wasteQty = wasteByProductId.get(product.id) ?? new Decimal(0);
    const productionConsumedQty = productionConsumedByProductId.get(product.id) ?? new Decimal(0);
    const salesQty = salesConsumedByProductId.get(product.id) ?? new Decimal(0);
    const requisicionesInQty = requisicionesInByProductId.get(product.id) ?? new Decimal(0);
    const requisicionesOutQty = requisicionesOutByProductId.get(product.id) ?? new Decimal(0);
    const transformedInQty = transformadoSalePorProductId.get(product.id) ?? new Decimal(0);
    const transformedOutQty = transformadoEntraPorProductId.get(product.id) ?? new Decimal(0);
    const theoreticalFinalQty = initialQty
      .plus(purchasesQty)
      .plus(bonificacionesQty)
      .minus(devolucionesQty)
      .plus(requisicionesInQty)
      .plus(transformedInQty)
      .minus(wasteQty)
      .minus(productionConsumedQty)
      .minus(salesQty)
      .minus(requisicionesOutQty)
      .minus(transformedOutQty);
    const actualFinalQty = finalByKey ? finalByKey.get(product.id) ?? new Decimal(0) : null;
    const varianceQty = actualFinalQty !== null ? actualFinalQty.minus(theoreticalFinalQty) : null;
    const variancePct =
      varianceQty !== null && !theoreticalFinalQty.isZero()
        ? varianceQty.dividedBy(theoreticalFinalQty.abs()).times(100)
        : null;
    const unitCost = productCosts.get(product.id) ?? new Decimal(0);
    const varianceAmount = varianceQty !== null ? varianceQty.times(unitCost) : null;

    return {
      itemId: product.id,
      itemType: "product" as const,
      name: product.name,
      categoryName: product.category?.name ?? null,
      costGroupName: product.category?.costGroup?.name ?? null,
      unitLabel: UNIT_LABELS[product.baseUnit as UnitValue],
      unitCost: unitCost.toNumber(),
      presentationUnitLabel: product.presentationUnitLabel,
      presentationUnitQty: product.presentationUnitQty ? Number(product.presentationUnitQty) : null,
      initialQty: initialQty.toNumber(),
      purchasesQty: purchasesQty.toNumber(),
      bonificacionesQty: bonificacionesQty.toNumber(),
      devolucionesQty: devolucionesQty.toNumber(),
      producedQty: 0,
      wasteQty: wasteQty.toNumber(),
      productionConsumedQty: productionConsumedQty.toNumber(),
      salesQty: salesQty.toNumber(),
      requisicionesInQty: requisicionesInQty.toNumber(),
      requisicionesOutQty: requisicionesOutQty.toNumber(),
      transformedInQty: transformedInQty.toNumber(),
      transformedOutQty: transformedOutQty.toNumber(),
      theoreticalFinalQty: theoreticalFinalQty.toNumber(),
      actualFinalQty: actualFinalQty !== null ? actualFinalQty.toNumber() : null,
      varianceQty: varianceQty !== null ? varianceQty.toNumber() : null,
      variancePct: variancePct !== null ? variancePct.toNumber() : null,
      varianceAmount: varianceAmount !== null ? varianceAmount.toNumber() : null,
      previousVarianceQty: null,
      comment: commentByKey.get(product.id) ?? null,
    };
  });

  const subRecipeRows: AuditRow[] = subRecipes.map((recipe) => {
    const initialQty = initialByKey.get(recipe.id) ?? new Decimal(0);
    const producedQty = producedBySubRecipeId.get(recipe.id) ?? new Decimal(0);
    const wasteQty = wasteBySubRecipeId.get(recipe.id) ?? new Decimal(0);
    const productionConsumedQty = productionConsumedBySubRecipeId.get(recipe.id) ?? new Decimal(0);
    const salesQty = salesConsumedBySubRecipeId.get(recipe.id) ?? new Decimal(0);
    const requisicionesInQty = requisicionesInBySubRecipeId.get(recipe.id) ?? new Decimal(0);
    const requisicionesOutQty = requisicionesOutBySubRecipeId.get(recipe.id) ?? new Decimal(0);
    const transformedInQty = transformadoEntraPorSubRecipeId.get(recipe.id) ?? new Decimal(0);
    const theoreticalFinalQty = initialQty
      .plus(producedQty)
      .plus(requisicionesInQty)
      .minus(wasteQty)
      .minus(productionConsumedQty)
      .minus(salesQty)
      .minus(requisicionesOutQty)
      .minus(transformedInQty);
    const actualFinalQty = finalByKey ? finalByKey.get(recipe.id) ?? new Decimal(0) : null;
    const varianceQty = actualFinalQty !== null ? actualFinalQty.minus(theoreticalFinalQty) : null;
    const variancePct =
      varianceQty !== null && !theoreticalFinalQty.isZero()
        ? varianceQty.dividedBy(theoreticalFinalQty.abs()).times(100)
        : null;

    let unitCost = new Decimal(0);
    if (!recipe.yieldQty.isZero()) {
      try {
        unitCost = getRecipeCost(recipe.id, graph, costMemo).dividedBy(recipe.yieldQty);
      } catch {
        unitCost = new Decimal(0);
      }
    }
    const varianceAmount = varianceQty !== null ? varianceQty.times(unitCost) : null;

    return {
      itemId: recipe.id,
      itemType: "subrecipe" as const,
      name: recipe.name,
      categoryName: recipe.category?.name ?? null,
      costGroupName: recipe.category?.costGroup?.name ?? null,
      unitLabel: UNIT_LABELS[recipe.yieldUnit as UnitValue],
      unitCost: unitCost.toNumber(),
      presentationUnitLabel: null,
      presentationUnitQty: null,
      initialQty: initialQty.toNumber(),
      purchasesQty: 0,
      // Una subreceta no se bonifica ni se le devuelve al proveedor: no se compra, se produce
      // aqui adentro.
      bonificacionesQty: 0,
      devolucionesQty: 0,
      producedQty: producedQty.toNumber(),
      wasteQty: wasteQty.toNumber(),
      productionConsumedQty: productionConsumedQty.toNumber(),
      salesQty: salesQty.toNumber(),
      requisicionesInQty: requisicionesInQty.toNumber(),
      requisicionesOutQty: requisicionesOutQty.toNumber(),
      // Lo que se porciono de esta mezcla. Lo que se produjo al vuelo para cubrirlo ya esta
      // arriba en producedQty: es un ProductionEntry normal, contado por el camino de siempre.
      transformedInQty: transformedInQty.toNumber(),
      // Una mezcla no SALE de una transformacion: de ahi salen porciones, que son productos.
      transformedOutQty: 0,
      theoreticalFinalQty: theoreticalFinalQty.toNumber(),
      actualFinalQty: actualFinalQty !== null ? actualFinalQty.toNumber() : null,
      varianceQty: varianceQty !== null ? varianceQty.toNumber() : null,
      variancePct: variancePct !== null ? variancePct.toNumber() : null,
      varianceAmount: varianceAmount !== null ? varianceAmount.toNumber() : null,
      previousVarianceQty: null,
      comment: commentByKey.get(recipe.id) ?? null,
    };
  });

  const rows = [...productRows, ...subRecipeRows];

  if (includePreviousVariance) {
    const priorCount = await cliente.inventoryCount.findFirst({
      // Del MISMO almacen: el conteo anterior de la panaderia no explica la variacion de la
      // operacion, y compararlos daria una cifra que no significa nada.
      where: {
        sucursalId,
        date: { lt: initialCount.date },
        warehouseId: initialCount.warehouseId,
      },
      orderBy: { date: "desc" },
      select: { id: true },
    });
    if (priorCount) {
      const priorResult = await computeInventoryAudit(
        organizationId,
        sucursalId,
        priorCount.id,
        initialCountId,
        { includePreviousVariance: false },
        cliente,
      );
      const priorVarianceByKey = new Map(priorResult.rows.map((r) => [`${r.itemType}:${r.itemId}`, r.varianceQty]));
      for (const row of rows) {
        row.previousVarianceQty = priorVarianceByKey.get(`${row.itemType}:${row.itemId}`) ?? null;
      }
    }
  }

  const { totalShortageAmount, totalSurplusAmount } = sumVarianceAmounts(rows);

  // El precio de venta capturado es el de la carta y trae IVA, igual que en el Estado de
  // resultados. Se le quita aqui una sola vez: lo que sale de esta funcion ya es venta neta.
  const ventaBruta = sales.reduce(
    (total, sale) => total.plus(new Decimal(sale.quantitySold).times(sale.unitPrice)),
    new Decimal(0),
  );
  const salesTotal = sinIva(ventaBruta, Number(organization.salesIvaRate)).toNumber();

  return {
    initialDateLabel: initialCount.date.toLocaleDateString("es-MX", { timeZone: "UTC" }),
    finalDateLabel: finalCount ? finalCount.date.toLocaleDateString("es-MX", { timeZone: "UTC" }) : null,
    finalCountId: finalCount ? finalCount.id : null,
    rows,
    totalShortageAmount,
    totalSurplusAmount,
    salesTotal,
  };
}

export type TheoreticalStock = {
  /** false si la sucursal todavia no tiene ningun conteo de inventario (no hay de donde partir). */
  hasBaseline: boolean;
  /**
   * El conteo del que cuelga. Con varios almacenes hay uno por almacen y aqui va el del primero,
   * nada mas para tener a donde ir; la frase de `asOfLabel` es la que dice la verdad.
   */
  initialCountId: string | null;
  /** Frase ya armada ("el conteo del 12/12/2026", "el conteo mas reciente de cada almacen"). */
  asOfLabel: string | null;
  /** productId -> cantidad teorica a hoy, en la unidad base del producto. */
  productQty: Map<string, Decimal>;
  /** subRecipeId -> cantidad teorica a hoy, en la unidad de rendimiento de la subreceta. */
  subRecipeQty: Map<string, Decimal>;
};

/**
 * Existencia teorica a HOY (no a la fecha del ultimo conteo): toma el conteo mas reciente de la
 * sucursal como punto de partida y lo rueda hacia adelante con todos los movimientos desde
 * entonces (compras, mermas, produccion, ventas, requisiciones), usando la misma logica que
 * computeInventoryAudit con finalCountId=null ("proyeccion a hoy"). Pensado para cualquier modulo
 * que necesite "cuanto tengo ahorita" sin pedirle al usuario que elija un conteo -- ej. Pedido
 * sugerido y Proyeccion de compras -- en vez de cada quien mantener su propia nocion de inventario
 * actual (el bug original de /orders/new: usaba la cantidad cruda del ultimo conteo, ignorando todo
 * lo que paso despues).
 */
export async function getTheoreticalStock(
  organizationId: string,
  sucursalId: string,
  /** Ver computeInventoryAudit. */
  cliente: Cliente = prisma,
): Promise<TheoreticalStock> {
  // "Cuanto tengo ahorita" es de la SUCURSAL, pero el conteo del que cuelga es de un almacen.
  // Sin repartir, "el conteo mas reciente de la sucursal" era el de la panaderia y el pedido
  // sugerido salia calculado sobre la hoja de la panaderia para los 643 productos. Se calcula
  // un pedazo por almacen, cada uno desde su propio conteo, y se suman.
  const cajones = await cajonesDeLectura(organizationId, sucursalId, null, cliente);

  const pedazos = await Promise.all(
    cajones.map(async (cajon) => {
      const ultimo = await cliente.inventoryCount.findFirst({
        where: { sucursalId, AND: [dondeElAlmacen(cajon)] },
        orderBy: { date: "desc" },
        select: { id: true },
      });
      if (!ultimo) return null;
      const resultado = await computeInventoryAudit(
        organizationId,
        sucursalId,
        ultimo.id,
        null,
        { includePreviousVariance: false },
        cliente,
      );
      return { countId: ultimo.id, resultado };
    }),
  );

  const conConteo = pedazos.filter((p): p is NonNullable<typeof p> => p !== null);
  if (conConteo.length === 0) {
    return {
      hasBaseline: false,
      initialCountId: null,
      asOfLabel: null,
      productQty: new Map(),
      subRecipeQty: new Map(),
    };
  }

  const productQty = new Map<string, Decimal>();
  const subRecipeQty = new Map<string, Decimal>();
  for (const { resultado } of conConteo) {
    for (const row of resultado.rows) {
      const target = row.itemType === "product" ? productQty : subRecipeQty;
      const ya = target.get(row.itemId) ?? new Decimal(0);
      target.set(row.itemId, ya.plus(row.theoreticalFinalQty));
    }
  }

  return {
    hasBaseline: true,
    // Con varios almacenes no hay UN conteo del que cuelgue todo. Se devuelve el del primero
    // para que quien quiera abrirlo tenga a donde ir, y la etiqueta dice que fueron varios.
    initialCountId: conConteo[0].countId,
    // Frase completa, no una fecha suelta: con varios almacenes no hay UNA fecha de la que
    // cuelgue todo, y poner la mas reciente seria decir que el resto se conto ese dia.
    asOfLabel:
      conConteo.length === 1
        ? `el conteo del ${conConteo[0].resultado.initialDateLabel}`
        : "el conteo mas reciente de cada almacen",
    productQty,
    subRecipeQty,
  };
}

export type KardexMovement = {
  date: Date;
  dateLabel: string;
  type:
    | "compra"
    | "bonificacion"
    | "merma"
    | "venta"
    | "produccion_entrada"
    | "produccion_salida"
    | "requisicion_entrada"
    | "requisicion_salida"
    | "porcionamiento_salida"
    | "porcionamiento_entrada"
    | "limpieza_entrada";
  label: string;
  qtyDelta: number;
  runningBalance: number;
  href: string | null;
};

export type ItemKardex = {
  itemName: string;
  categoryName: string | null;
  unitLabel: string;
  presentationUnitLabel: string | null;
  presentationUnitQty: number | null;
  initialDateLabel: string;
  initialQty: number;
  finalDateLabel: string | null;
  theoreticalFinalQty: number;
  actualFinalQty: number | null;
  varianceQty: number | null;
  movements: KardexMovement[];
};

function dateLabel(d: Date): string {
  return d.toLocaleDateString("es-MX", { timeZone: "UTC" });
}

/**
 * Detalle cronologico de todos los movimientos que la auditoria contemplo para un producto o
 * subreceta: cada compra recibida, cada merma, cada produccion (entrada si es la subreceta
 * producida, salida si se consumio como ingrediente de otra) y cada venta que lo consumio
 * (directo o via subreceta), con saldo corrido desde el inventario inicial hasta el teorico.
 */
export async function computeItemKardex(
  organizationId: string,
  sucursalId: string,
  itemType: ItemType,
  itemId: string,
  initialCountId: string,
  finalCountId: string | null,
  /** Ver computeInventoryAudit. */
  cliente: Cliente = prisma,
): Promise<ItemKardex> {
  const [item, initialCount, finalCount] = await Promise.all([
    itemType === "product"
      ? cliente.product.findFirst({ where: { id: itemId, organizationId }, include: { category: true } })
      : cliente.recipe.findFirst({ where: { id: itemId, organizationId }, include: { category: true } }),
    cliente.inventoryCount.findFirst({
      where: { id: initialCountId, sucursalId },
      include: { items: true },
    }),
    finalCountId
      ? cliente.inventoryCount.findFirst({
          where: { id: finalCountId, sucursalId },
          include: { items: true },
        })
      : Promise.resolve(null),
  ]);
  if (!item) throw new Error(itemType === "product" ? "Producto no encontrado." : "Subreceta no encontrada.");
  if (!initialCount) throw new Error("Conteo inicial no encontrado.");
  if (finalCount && finalCount.warehouseId !== initialCount.warehouseId) {
    throw new Error("Los dos conteos son de almacenes distintos.");
  }

  // El mismo recorte que computeInventoryAudit: este es su detalle renglon por renglon, y si
  // trajera movimientos de otro almacen el detalle no sumaria lo que dice el total de arriba.
  const sucursal = await cliente.sucursal.findUniqueOrThrow({
    where: { id: sucursalId },
    select: { defaultWarehouseId: true },
  });
  const almacen = cajonDelConteo(sucursal.defaultWarehouseId, initialCount.warehouseId);
  const deEsteAlmacen = dondeElAlmacen(almacen);

  const unitLabel =
    itemType === "product"
      ? UNIT_LABELS[(item as { baseUnit: UnitValue }).baseUnit]
      : UNIT_LABELS[(item as { yieldUnit: UnitValue }).yieldUnit];
  const presentationUnitLabel =
    itemType === "product" ? (item as { presentationUnitLabel: string | null }).presentationUnitLabel : null;
  const presentationUnitQtyRaw =
    itemType === "product" ? (item as { presentationUnitQty: Decimal | null }).presentationUnitQty : null;
  const presentationUnitQty = presentationUnitQtyRaw ? Number(presentationUnitQtyRaw) : null;

  const rangeStart = initialCount.date;
  const rangeEnd = finalCount?.date ?? null;
  const dateFilter = rangeEnd ? { gt: rangeStart, lte: rangeEnd } : { gt: rangeStart };

  const [
    purchases,
    bonificaciones,
    wasteEntries,
    ownProduction,
    allProduction,
    sales,
    requisicionesOut,
    requisicionesIn,
    porcionamientosDeProducto,
    porcionesProducidas,
    salidasDeTransformacion,
    limpiezasRecibidas,
    graph,
  ] = await Promise.all([
    itemType === "product"
      ? cliente.purchase.findMany({
          where: { sucursalId, productId: itemId, purchaseDate: dateFilter, AND: [deEsteAlmacen] },
          include: { supplier: true },
        })
      : Promise.resolve([]),
    // Lo bonificado, que entro igual que una compra. Una subreceta no se bonifica porque no se
    // compra: se produce aqui adentro.
    itemType === "product"
      ? cliente.bonificacion.findMany({
          where: { sucursalId, productId: itemId, date: dateFilter, AND: [deEsteAlmacen] },
          include: { supplier: true },
        })
      : Promise.resolve([]),
    itemType === "product"
      ? cliente.wasteEntry.findMany({
          where: { sucursalId, productId: itemId, date: dateFilter, AND: [deEsteAlmacen] },
        })
      : cliente.wasteEntry.findMany({
          where: { sucursalId, subRecipeId: itemId, date: dateFilter, AND: [deEsteAlmacen] },
        }),
    itemType === "subrecipe"
      ? cliente.productionEntry.findMany({
          where: { sucursalId, subRecipeId: itemId, date: dateFilter, AND: [deEsteAlmacen] },
        })
      : Promise.resolve([]),
    cliente.productionEntry.findMany({
      where: { sucursalId, date: dateFilter, AND: [deEsteAlmacen] },
      include: { subRecipe: { select: { name: true } } },
    }),
    cliente.dailySale.findMany({
      where: { sucursalId, date: dateFilter, AND: [deEsteAlmacen] },
      include: { recipe: { select: { name: true } } },
    }),
    itemType === "product"
      ? cliente.requisicionItem.findMany({
          where: {
            productId: itemId,
            requisicion: { fromSucursalId: sucursalId, date: dateFilter },
            AND: [deEsteAlmacen],
          },
          include: {
            destWarehouse: { select: { name: true } },
            requisicion: { include: { toSucursal: { select: { name: true } } } },
          },
        })
      : cliente.requisicionItem.findMany({
          where: {
            subRecipeId: itemId,
            requisicion: { fromSucursalId: sucursalId, date: dateFilter },
            AND: [deEsteAlmacen],
          },
          include: {
            destWarehouse: { select: { name: true } },
            requisicion: { include: { toSucursal: { select: { name: true } } } },
          },
        }),
    itemType === "product"
      ? cliente.requisicionItem.findMany({
          where: {
            productId: itemId,
            requisicion: { toSucursalId: sucursalId, date: dateFilter },
            AND: [dondeElAlmacen(almacen, "destWarehouseId")],
          },
          include: {
            warehouse: { select: { name: true } },
            requisicion: { include: { fromSucursal: { select: { name: true } } } },
          },
        })
      : cliente.requisicionItem.findMany({
          where: {
            destSubRecipeId: itemId,
            requisicion: { toSucursalId: sucursalId, date: dateFilter },
            AND: [dondeElAlmacen(almacen, "destWarehouseId")],
          },
          include: {
            warehouse: { select: { name: true } },
            requisicion: { include: { fromSucursal: { select: { name: true } } } },
          },
        }),
    // Porcionar consume el producto a granel que entro...
    itemType === "product"
      ? cliente.portioningEntry.findMany({
          where: { sucursalId, productId: itemId, date: dateFilter, AND: [deEsteAlmacen] },
          select: { date: true, initialQty: true, folio: true },
        })
      : Promise.resolve([]),
    // ...y da de alta las porciones que salieron, que son recetas.
    itemType === "subrecipe"
      ? cliente.portioningOutput.findMany({
          where: {
            recipeId: itemId,
            portioningEntry: { sucursalId, date: dateFilter },
            AND: [dondeElAlmacenDe("portioningEntry", almacen)],
          },
          include: {
            portioningEntry: { select: { date: true, folio: true, ...SELECT_ORIGEN } },
          },
        })
      : Promise.resolve([]),
    // Lo que salio de transformar otro producto: porciones (CAMARON 20 G) o granel habilitado
    // (CAMARON LIMPIO). Desde que las porciones son productos, las dos cosas viven aqui.
    itemType === "product"
      ? cliente.portioningOutput.findMany({
          where: {
            productId: itemId,
            portioningEntry: { sucursalId, date: dateFilter },
            AND: [dondeElAlmacenDe("portioningEntry", almacen)],
          },
          include: {
            portioningEntry: { select: { date: true, folio: true, ...SELECT_ORIGEN } },
          },
        })
      : Promise.resolve([]),
    // Limpiezas viejas, de antes de que la salida se guardara como renglon: su producto de
    // salida vivia en la entrada. Se piden solo las que no tienen renglones, para no contar dos
    // veces las nuevas.
    itemType === "product"
      ? cliente.portioningEntry.findMany({
          where: {
            sucursalId,
            type: "CLEANING",
            outputProductId: itemId,
            date: dateFilter,
            outputs: { none: {} },
            AND: [deEsteAlmacen],
          },
          select: { date: true, outputQty: true, folio: true, ...SELECT_ORIGEN },
        })
      : Promise.resolve([]),
    loadOrgRecipeGraph(organizationId, sucursalId, { conHistorial: true }, cliente),
  ]);

  const itemBaseUnit =
    itemType === "product"
      ? (item as { baseUnit: UnitValue }).baseUnit
      : (item as { yieldUnit: UnitValue }).yieldUnit;

  const movements: (KardexMovement & { sortIndex: number })[] = [];

  purchases.forEach((purchase, index) => {
    let qtyInBase: Decimal;
    try {
      qtyInBase = convertQty(
        purchase.presentationQty,
        purchase.presentationUnit as UnitValue,
        (item as { baseUnit: UnitValue }).baseUnit,
      );
    } catch {
      return;
    }
    movements.push({
      date: purchase.purchaseDate,
      dateLabel: dateLabel(purchase.purchaseDate),
      type: "compra",
      label: `Compra${purchase.supplier ? ` - ${purchase.supplier.name}` : ""} (${purchase.presentationLabel})`,
      qtyDelta: qtyInBase.toNumber(),
      runningBalance: 0,
      href: "/purchases",
      sortIndex: index,
    });
  });

  bonificaciones.forEach((bono, index) => {
    let qtyInBase: Decimal;
    try {
      qtyInBase = convertQty(
        bono.presentationQty,
        bono.presentationUnit as UnitValue,
        (item as { baseUnit: UnitValue }).baseUnit,
      );
    } catch {
      return;
    }
    movements.push({
      date: bono.date,
      dateLabel: dateLabel(bono.date),
      type: "bonificacion",
      label: `Bonificacion${bono.supplier ? ` - ${bono.supplier.name}` : ""} (${bono.presentationLabel})`,
      qtyDelta: qtyInBase.toNumber(),
      runningBalance: 0,
      href: `/bonificaciones/${bono.folio}`,
      sortIndex: index,
    });
  });

  wasteEntries.forEach((entry, index) => {
    let qtyInBase: Decimal;
    try {
      qtyInBase = convertQty(entry.quantity, entry.unit as UnitValue, itemBaseUnit);
    } catch {
      return;
    }
    movements.push({
      date: entry.date,
      dateLabel: dateLabel(entry.date),
      type: "merma",
      // El kardex dice el concepto real: una cortesia o una prueba descuentan igual que una
      // merma, pero leerlas todas como "merma" hace parecer que se tira mucho mas de lo que se
      // tira.
      label: (() => {
        const concepto =
          entry.concept === "SERVICIO"
            ? "Salida a servicio"
            : entry.concept === "PERSONAL"
              ? "Consumo de personal"
              : entry.concept === "PRUEBAS"
                ? "Pruebas"
                : "Merma";
        return entry.comment ? `${concepto} - ${entry.comment}` : concepto;
      })(),
      qtyDelta: -qtyInBase.toNumber(),
      runningBalance: 0,
      href: "/waste",
      sortIndex: 1000 + index,
    });
  });

  ownProduction.forEach((entry, index) => {
    movements.push({
      date: entry.date,
      dateLabel: dateLabel(entry.date),
      type: "produccion_entrada",
      label: entry.comment ? `Produccion - ${entry.comment}` : "Produccion",
      qtyDelta: Number(entry.quantity),
      runningBalance: 0,
      href: "/production",
      sortIndex: 2000 + index,
    });
  });

  allProduction.forEach((entry, index) => {
    if (entry.subRecipeId === itemId) return;
    const usage = safeUsage(entry.subRecipeId, graph, entry.date);
    if (!usage) return;
    const perUnit = itemType === "product" ? usage.products.get(itemId) : usage.subRecipes.get(itemId);
    if (!perUnit || perUnit.isZero()) return;
    const consumed = perUnit.times(entry.quantity);
    movements.push({
      date: entry.date,
      dateLabel: dateLabel(entry.date),
      type: "produccion_salida",
      label: `Produccion: ${Number(entry.quantity)} x ${entry.subRecipe.name} (consumo)`,
      qtyDelta: -consumed.toNumber(),
      runningBalance: 0,
      href: "/production",
      sortIndex: 3000 + index,
    });
  });

  porcionamientosDeProducto.forEach((entry, index) => {
    movements.push({
      date: entry.date,
      dateLabel: dateLabel(entry.date),
      type: "porcionamiento_salida",
      label: `Porcionamiento POR-${String(entry.folio).padStart(4, "0")}`,
      qtyDelta: -Number(entry.initialQty),
      runningBalance: 0,
      href: "/portioning",
      sortIndex: 3500 + index,
    });
  });

  porcionesProducidas.forEach((output, index) => {
    movements.push({
      date: output.portioningEntry.date,
      dateLabel: dateLabel(output.portioningEntry.date),
      type: "porcionamiento_entrada",
      label: `Porcionamiento de ${origenDe(output.portioningEntry).nombre}`,
      qtyDelta: output.portions ?? 0,
      runningBalance: 0,
      href: "/portioning",
      sortIndex: 3600 + index,
    });
  });

  salidasDeTransformacion.forEach((output, index) => {
    movements.push({
      date: output.portioningEntry.date,
      dateLabel: dateLabel(output.portioningEntry.date),
      type: "porcionamiento_entrada",
      label: `Transformacion de ${origenDe(output.portioningEntry).nombre}`,
      qtyDelta: Number(output.qty ?? 0),
      runningBalance: 0,
      href: "/portioning",
      sortIndex: 3650 + index,
    });
  });

  limpiezasRecibidas.forEach((entry, index) => {
    movements.push({
      date: entry.date,
      dateLabel: dateLabel(entry.date),
      type: "limpieza_entrada",
      label: `Limpieza de ${origenDe(entry).nombre}`,
      qtyDelta: Number(entry.outputQty ?? 0),
      runningBalance: 0,
      href: "/portioning",
      sortIndex: 3700 + index,
    });
  });

  sales.forEach((sale, index) => {
    const usage = safeUsage(sale.recipeId, graph, sale.date);
    if (!usage) return;
    const perUnit = itemType === "product" ? usage.products.get(itemId) : usage.subRecipes.get(itemId);
    if (!perUnit || perUnit.isZero()) return;
    const consumed = perUnit.times(sale.quantitySold);
    movements.push({
      date: sale.date,
      dateLabel: dateLabel(sale.date),
      type: "venta",
      label: `Venta: ${Number(sale.quantitySold)} x ${sale.recipe.name}`,
      qtyDelta: -consumed.toNumber(),
      runningBalance: 0,
      href: `/recipes/${sale.recipeId}`,
      sortIndex: 4000 + index,
    });
  });

  requisicionesOut.forEach((reqItem, index) => {
    let qtyInBase: Decimal;
    try {
      qtyInBase = convertQty(reqItem.quantity, reqItem.unit as UnitValue, itemBaseUnit);
    } catch {
      return;
    }
    movements.push({
      date: reqItem.requisicion.date,
      dateLabel: dateLabel(reqItem.requisicion.date),
      type: "requisicion_salida",
      // Un traspaso de la sucursal a si misma --barra a cocina-- diria "(a LA MAR)" estando en
      // LA MAR. Lo que se movio es el almacen, asi que es el almacen el que se nombra.
      label:
        reqItem.requisicion.fromSucursalId === reqItem.requisicion.toSucursalId
          ? `Traspaso ${formatRequisicionFolio(reqItem.requisicion.folio)} (al almacen ${reqItem.destWarehouse?.name ?? "destino"})`
          : `Requisicion: ${formatRequisicionFolio(reqItem.requisicion.folio)} (a ${reqItem.requisicion.toSucursal.name})`,
      qtyDelta: -qtyInBase.toNumber(),
      runningBalance: 0,
      href: `/requisitions/${reqItem.requisicionId}`,
      sortIndex: 5000 + index,
    });
  });

  requisicionesIn.forEach((reqItem, index) => {
    let qtyInBase: Decimal;
    try {
      qtyInBase = convertQty(reqItem.quantity, reqItem.unit as UnitValue, itemBaseUnit);
    } catch {
      return;
    }
    movements.push({
      date: reqItem.requisicion.date,
      dateLabel: dateLabel(reqItem.requisicion.date),
      type: "requisicion_entrada",
      label:
        reqItem.requisicion.fromSucursalId === reqItem.requisicion.toSucursalId
          ? `Traspaso ${formatRequisicionFolio(reqItem.requisicion.folio)} (del almacen ${reqItem.warehouse?.name ?? "origen"})`
          : `Requisicion: ${formatRequisicionFolio(reqItem.requisicion.folio)} (de ${reqItem.requisicion.fromSucursal.name})`,
      qtyDelta: qtyInBase.toNumber(),
      runningBalance: 0,
      href: `/requisitions/${reqItem.requisicionId}`,
      sortIndex: 6000 + index,
    });
  });

  movements.sort((a, b) => a.date.getTime() - b.date.getTime() || a.sortIndex - b.sortIndex);

  const initialItem = initialCount.items.find((i) =>
    itemType === "product" ? i.productId === itemId : i.subRecipeId === itemId,
  );
  const initialQty = initialItem ? Number(initialItem.quantity) : 0;

  let running = initialQty;
  for (const movement of movements) {
    running += movement.qtyDelta;
    movement.runningBalance = running;
  }

  const finalItem = finalCount?.items.find((i) =>
    itemType === "product" ? i.productId === itemId : i.subRecipeId === itemId,
  );
  const actualFinalQty = finalCount ? (finalItem ? Number(finalItem.quantity) : 0) : null;
  const varianceQty = actualFinalQty !== null ? actualFinalQty - running : null;

  return {
    itemName: item.name,
    categoryName: item.category?.name ?? null,
    unitLabel,
    presentationUnitLabel,
    presentationUnitQty,
    initialDateLabel: dateLabel(initialCount.date),
    initialQty,
    finalDateLabel: finalCount ? dateLabel(finalCount.date) : null,
    theoreticalFinalQty: running,
    actualFinalQty,
    varianceQty,
    movements: movements.map(({ sortIndex: _sortIndex, ...m }) => m),
  };
}
