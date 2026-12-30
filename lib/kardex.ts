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
import type { AlmacenesVisibles } from "@/lib/almacenes/permiso";
import {
  cajonesDeLectura,
  dondeElAlmacen,
  dondeElAlmacenDe,
  resolverAlmacenDeLectura,
  type AlmacenDeLectura,
} from "@/lib/almacenes/lectura";
import type { Cliente } from "@/lib/gente/sucursal";
import { ZONA_HORARIA } from "@/lib/format";
import { formatPurchaseFolio } from "@/lib/purchases/folio";
import { formatBonificacionFolio } from "@/lib/bonificaciones/folio";
import { formatNotaDeCreditoFolio } from "@/lib/notas-de-credito/folio";
import { formatPortioningFolio } from "@/lib/portioning/query";
import { origenDe, SELECT_ORIGEN } from "@/lib/transformaciones/origen";
import { formatRequisicionFolio } from "@/lib/requisitions/folio";
import {
  KARDEX_TYPE_LABELS,
  type ArticuloTipo,
  type CorteRow,
  type InventarioAlCorte,
  type KardexRow,
  type KardexType,
  type KardexTotals,
} from "@/lib/kardex-types";

export * from "@/lib/kardex-types";

/**
 * Kardex: todos los movimientos de inventario, en orden, con quien los capturo y a que hora.
 *
 * Se mueven dos cosas y las dos llevan inventario propio: los PRODUCTOS del catalogo y las
 * SUBRECETAS de la sucursal. Una salsa se produce, se traspasa, se cuenta, se merma y se gasta
 * al vender el platillo que la lleva; nada de eso es un producto y todo eso es inventario.
 *
 * Mide lo mismo que la auditoria, pero por movimiento en vez de por total y con fechas libres en
 * vez de conteo a conteo. Dos criterios que se heredan de ahi a proposito:
 *
 * - El consumo es siempre de UN SOLO NIVEL: lo que la receta lista directo. Vender un platillo
 *   descuenta sus productos y sus subrecetas; lo que esas subrecetas llevan adentro ya salio
 *   cuando la subreceta se produjo. Bajar recursivamente lo contaria dos veces.
 * - Las compras salen de Compras y nada mas. Recibir un pedido registra la compra, asi que leer
 *   tambien los renglones del pedido duplicaria la entrada.
 */

function dateLabelOf(d: Date): string {
  return d.toLocaleDateString("es-MX", { timeZone: "UTC" });
}

function timeLabelOf(d: Date | null | undefined): string {
  if (!d) return "";
  return d.toLocaleTimeString("es-MX", { timeZone: ZONA_HORARIA, timeStyle: "short" });
}

type UserLike = { name: string | null; firstName: string | null; lastName: string | null; email: string } | null;

function userLabel(user: UserLike): string | null {
  if (!user) return null;
  const nombre = [user.firstName, user.lastName].filter(Boolean).join(" ").trim();
  return nombre || user.name || user.email;
}

const USER_SELECT = {
  select: { name: true, firstName: true, lastName: true, email: true },
} as const;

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

/** Un articulo del kardex: producto del catalogo o subreceta de esta sucursal. */
export type ArticuloRef = { id: string; tipo: "producto" | "subreceta"; nombre: string };

/**
 * De que es el id que mandaron: producto o subreceta.
 *
 * Se resuelve antes de consultar nada porque el filtro de base de datos no es el mismo para los
 * dos, y sin saberlo habria que traer todos los movimientos de la sucursal para tirar casi
 * todos en memoria.
 */
async function resolverArticulo(
  organizationId: string,
  sucursalId: string,
  articuloId: string,
  cliente: Cliente = prisma,
): Promise<ArticuloRef | null> {
  const [producto, subreceta] = await Promise.all([
    cliente.product.findFirst({
      where: { id: articuloId, organizationId },
      select: { id: true, name: true },
    }),
    cliente.recipe.findFirst({
      where: { id: articuloId, organizationId },
      select: { id: true, name: true },
    }),
  ]);
  if (producto) return { id: producto.id, tipo: "producto", nombre: producto.name };
  if (subreceta) return { id: subreceta.id, tipo: "subreceta", nombre: subreceta.name };
  return null;
}

/** Rango en UTC explicito: las fechas de los movimientos se guardan como medianoche UTC. */
function dateRange(dateFrom: string, dateTo: string) {
  return {
    ...(dateFrom ? { gte: new Date(`${dateFrom}T00:00:00.000Z`) } : {}),
    ...(dateTo ? { lte: new Date(`${dateTo}T23:59:59.999Z`) } : {}),
  };
}

export async function loadKardexRows(
  organizationId: string,
  sucursalId: string,
  options: {
    articuloId?: string;
    dateFrom: string;
    dateTo: string;
    /**
     * Mirar un solo almacen. Sin esto se ven todos juntos, que es como se veia antes de que
     * existieran y es lo que tiene que seguir dando los mismos numeros.
     *
     * Se puede mandar el id (se resuelve y se valida aqui) o un almacen ya resuelto, que es lo
     * que hace computeInventarioAlCorte para no resolverlo dos veces.
     */
    almacen?: AlmacenDeLectura | null;
    warehouseId?: string | null;
    /**
     * Los almacenes que esta persona puede ver, o null cuando no esta restringida. Ver
     * lib/almacenes/permiso.ts.
     */
    visibles?: AlmacenesVisibles;
  },
  /**
   * El cliente de base de datos. Se recibe de afuera para que una prueba pueda pasar el de su
   * propia transaccion y ver los movimientos que acaba de escribir. Con el `prisma` del modulo,
   * una prueba que mete una compra a un almacen y luego pide su existencia no la encuentra, y
   * el que parece estar mal es el codigo.
   */
  cliente: Cliente = prisma,
): Promise<KardexRow[]> {
  const { articuloId, dateFrom, dateTo } = options;
  if (!dateFrom && !dateTo) return [];
  const rango = dateRange(dateFrom, dateTo);

  // Alguien restringido a un almacen mirando "Todos": su "todos" no es "sin filtro", es la
  // suma de los suyos. Se resuelve igual que el corte --un pedazo por cajon-- en vez de armar
  // un filtro que combine varios almacenes, que habria que escribir en las treinta consultas
  // de abajo y volver a escribir en la auditoria.
  if (options.almacen === undefined && !options.warehouseId && options.visibles) {
    const cajones = await cajonesDeLectura(
      organizationId,
      sucursalId,
      null,
      cliente,
      options.visibles,
    );
    const partes = await Promise.all(
      cajones.map((cajon) =>
        loadKardexRows(organizationId, sucursalId, { ...options, almacen: cajon }, cliente),
      ),
    );
    return ordenarKardex(partes.flat());
  }

  const almacen =
    options.almacen !== undefined
      ? options.almacen
      : await resolverAlmacenDeLectura(
          organizationId,
          sucursalId,
          options.warehouseId,
          cliente,
          options.visibles,
        );

  // Sale de un `AND` y no de un `...` a proposito: puede producir un OR, y varias de las
  // consultas de abajo ya traen el suyo. Ver dondeElAlmacen.
  const deEsteAlmacen = dondeElAlmacen(almacen);

  const filtro = articuloId
    ? await resolverArticulo(organizationId, sucursalId, articuloId, cliente)
    : null;
  // Pedir un articulo que no existe no es lo mismo que no pedir ninguno: lo segundo trae todo.
  if (articuloId && !filtro) return [];
  const filtroProducto = filtro?.tipo === "producto" ? filtro.id : null;
  const filtroSubreceta = filtro?.tipo === "subreceta" ? filtro.id : null;

  /** Filtro de renglon para las tablas que llevan productos y subrecetas en la misma columna. */
  const porArticulo = (campoSub: "subRecipeId" | "destSubRecipeId" = "subRecipeId") =>
    filtroProducto
      ? { productId: filtroProducto }
      : filtroSubreceta
        ? { [campoSub]: filtroSubreceta }
        : { OR: [{ productId: { not: null } }, { [campoSub]: { not: null } }] };

  const [
    products,
    recipes,
    purchases,
    bonificaciones,
    devoluciones,
    wasteEntries,
    requisicionesOut,
    requisicionesIn,
    transformaciones,
    salidasDeTransformacion,
    producciones,
    sales,
    graph,
  ] = await Promise.all([
    cliente.product.findMany({
      where: { organizationId, ...(filtroProducto ? { id: filtroProducto } : {}) },
      select: { id: true, name: true, baseUnit: true },
    }),
    cliente.recipe.findMany({
      where: { organizationId, ...(filtroSubreceta ? { id: filtroSubreceta } : {}) },
      select: { id: true, name: true, yieldUnit: true },
    }),
    // Solo los productos se compran: con el filtro en una subreceta no hay nada que leer.
    filtroSubreceta
      ? []
      : cliente.purchase.findMany({
          where: {
            sucursalId,
            purchaseDate: rango,
            ...(filtroProducto ? { productId: filtroProducto } : {}),
            AND: [deEsteAlmacen],
          },
          include: { supplier: { select: { name: true } }, createdBy: USER_SELECT },
        }),
    // La mercancia que el proveedor regalo. Esta aqui y no en la consulta de arriba porque es
    // otra tabla a proposito (ver el modelo Bonificacion), pero para el inventario es lo mismo
    // que una compra: entro al almacen y el teorico tiene que decirlo, o el conteo siguiente
    // marcaria un sobrante que nadie puede explicar. Solo los productos se bonifican.
    filtroSubreceta
      ? []
      : cliente.bonificacion.findMany({
          where: {
            sucursalId,
            date: rango,
            ...(filtroProducto ? { productId: filtroProducto } : {}),
            AND: [deEsteAlmacen],
          },
          include: { supplier: { select: { name: true } }, createdBy: USER_SELECT },
        }),
    // Lo devuelto al proveedor. Solo DEVOLUCION: un descuento no mueve mercancia.
    filtroSubreceta
      ? []
      : cliente.notaDeCreditoItem.findMany({
          where: {
            nota: { sucursalId, date: rango, tipo: "DEVOLUCION" },
            ...(filtroProducto ? { productId: filtroProducto } : { productId: { not: null } }),
            AND: [deEsteAlmacen],
          },
          include: {
            nota: {
              select: {
                folio: true,
                date: true,
                createdAt: true,
                invoiceFolio: true,
                supplier: { select: { name: true } },
                createdBy: USER_SELECT,
              },
            },
          },
        }),
    cliente.wasteEntry.findMany({
      where: { sucursalId, date: rango, AND: [porArticulo(), deEsteAlmacen] },
      include: { createdBy: USER_SELECT },
    }),
    cliente.requisicionItem.findMany({
      where: {
        requisicion: { fromSucursalId: sucursalId, date: rango },
        AND: [porArticulo(), deEsteAlmacen],
      },
      include: {
        destWarehouse: { select: { name: true } },
        requisicion: {
          include: { toSucursal: { select: { name: true } }, createdBy: USER_SELECT },
        },
      },
    }),
    // El que recibe acredita SU copia de la subreceta, no la del que la mando: cada sucursal
    // tiene la suya y son renglones de inventario distintos.
    cliente.requisicionItem.findMany({
      where: {
        requisicion: { toSucursalId: sucursalId, date: rango },
        // El que recibe filtra por el almacen de DESTINO: el de origen es un almacen de la otra
        // sucursal y aqui no significa nada.
        AND: [porArticulo("destSubRecipeId"), dondeElAlmacen(almacen, "destWarehouseId")],
      },
      include: {
        warehouse: { select: { name: true } },
        requisicion: {
          include: { fromSucursal: { select: { name: true } }, createdBy: USER_SELECT },
        },
      },
    }),
    // Lo que entra a transformarse: un producto a granel, o desde diciembre de 2026 una
    // mezcla. Antes aqui habia un atajo -"siempre es un producto entero"- que con las mezclas
    // habria dejado el Kardex de la mezcla sin el renglon que mas le importa: su salida.
    cliente.portioningEntry.findMany({
      where: {
        sucursalId,
        date: rango,
        ...(filtroProducto
          ? { productId: filtroProducto }
          : filtroSubreceta
            ? { subRecipeId: filtroSubreceta }
            : {}),
        AND: [deEsteAlmacen],
      },
      include: { createdBy: USER_SELECT },
    }),
    cliente.portioningOutput.findMany({
      where: {
        portioningEntry: { sucursalId, date: rango },
        AND: [
          filtroProducto
            ? { productId: filtroProducto }
            : filtroSubreceta
              ? { recipeId: filtroSubreceta }
              : { OR: [{ productId: { not: null } }, { recipeId: { not: null } }] },
          // La porcion no lleva almacen propio: hereda el de la transformacion que la produjo.
          dondeElAlmacenDe("portioningEntry", almacen),
        ],
      },
      include: {
        portioningEntry: {
          include: { ...SELECT_ORIGEN, createdBy: USER_SELECT },
        },
      },
    }),
    cliente.productionEntry.findMany({
      where: { sucursalId, date: rango, AND: [deEsteAlmacen] },
      include: { subRecipe: { select: { name: true } }, createdBy: USER_SELECT },
    }),
    cliente.dailySale.findMany({
      // El almacen lo decide el PLATILLO -si la michelada esta en Barra, su cerveza y su limon
      // salen de Barra- pero se lee de la VENTA, no de la receta, porque al capturarla se copio
      // ahi y se congelo. Preguntarle a la receta leeria el ajuste de hoy sobre las ventas de
      // hace meses, y eso movia existencia de verdad. Ver DailySale.warehouseId.
      where: { sucursalId, date: rango, AND: [deEsteAlmacen] },
      include: { recipe: { select: { name: true } }, createdBy: USER_SELECT },
    }),
    loadOrgRecipeGraph(organizationId, sucursalId, { conHistorial: true }, cliente),
  ]);

  const productById = new Map(products.map((p) => [p.id, p]));
  const recipeById = new Map(recipes.map((r) => [r.id, r]));
  const rows: KardexRow[] = [];

  type Base = Omit<KardexRow, "typeLabel" | "articuloNombre" | "unitLabel" | "articuloTipo">;

  function pushProducto(row: Base) {
    const product = productById.get(row.articuloId);
    if (!product) return;
    rows.push({
      ...row,
      articuloTipo: "producto",
      articuloNombre: product.name,
      unitLabel: UNIT_LABELS[product.baseUnit as UnitValue],
      typeLabel: KARDEX_TYPE_LABELS[row.type],
    });
  }

  function pushSubreceta(row: Base) {
    const recipe = recipeById.get(row.articuloId);
    if (!recipe) return;
    rows.push({
      ...row,
      articuloTipo: "subreceta",
      articuloNombre: recipe.name,
      unitLabel: UNIT_LABELS[recipe.yieldUnit as UnitValue],
      typeLabel: KARDEX_TYPE_LABELS[row.type],
    });
  }

  /** Pasa una cantidad a la unidad de inventario de la subreceta: su unidad de rendimiento. */
  function enUnidadDeSubreceta(
    subRecipeId: string,
    quantity: Decimal | number,
    unit: string,
  ): number | null {
    const recipe = recipeById.get(subRecipeId);
    if (!recipe) return null;
    try {
      return convertQty(quantity, unit as UnitValue, recipe.yieldUnit as UnitValue).toNumber();
    } catch {
      return null;
    }
  }

  for (const purchase of purchases) {
    const product = productById.get(purchase.productId);
    if (!product) continue;
    let qtyInBase: Decimal;
    try {
      qtyInBase = convertQty(
        purchase.presentationQty,
        purchase.presentationUnit as UnitValue,
        product.baseUnit as UnitValue,
      );
    } catch {
      continue;
    }
    pushProducto({
      id: `compra-${purchase.id}`,
      dateValue: purchase.purchaseDate.getTime(),
      dateLabel: dateLabelOf(purchase.purchaseDate),
      timeLabel: timeLabelOf(purchase.createdAt),
      createdAtValue: purchase.createdAt.getTime(),
      articuloId: purchase.productId,
      type: "compra",
      reference: purchase.invoiceFolio || formatPurchaseFolio(purchase.folio),
      detail: [purchase.supplier?.name, purchase.presentationLabel, purchase.comment]
        .filter(Boolean)
        .join(" · "),
      qtyDelta: qtyInBase.toNumber(),
      userName: userLabel(purchase.createdBy),
      href: `/purchases/${purchase.folio}`,
    });
  }

  for (const renglon of devoluciones) {
    if (!renglon.productId || renglon.presentationQty === null || !renglon.presentationUnit) {
      continue;
    }
    const product = productById.get(renglon.productId);
    if (!product) continue;
    let qtyInBase: Decimal;
    try {
      qtyInBase = convertQty(
        renglon.presentationQty,
        renglon.presentationUnit as UnitValue,
        product.baseUnit as UnitValue,
      );
    } catch {
      continue;
    }
    pushProducto({
      id: `devolucion-${renglon.id}`,
      dateValue: renglon.nota.date.getTime(),
      dateLabel: dateLabelOf(renglon.nota.date),
      timeLabel: timeLabelOf(renglon.nota.createdAt),
      createdAtValue: renglon.nota.createdAt.getTime(),
      articuloId: renglon.productId,
      type: "devolucion",
      reference: renglon.nota.invoiceFolio || formatNotaDeCreditoFolio(renglon.nota.folio),
      detail: [renglon.nota.supplier?.name, renglon.presentationLabel, renglon.comment]
        .filter(Boolean)
        .join(" · "),
      qtyDelta: qtyInBase.negated().toNumber(),
      userName: userLabel(renglon.nota.createdBy),
      href: `/notas-de-credito/${renglon.nota.folio}`,
    });
  }

  for (const bono of bonificaciones) {
    const product = productById.get(bono.productId);
    if (!product) continue;
    let qtyInBase: Decimal;
    try {
      qtyInBase = convertQty(
        bono.presentationQty,
        bono.presentationUnit as UnitValue,
        product.baseUnit as UnitValue,
      );
    } catch {
      continue;
    }
    pushProducto({
      id: `bonificacion-${bono.id}`,
      dateValue: bono.date.getTime(),
      dateLabel: dateLabelOf(bono.date),
      timeLabel: timeLabelOf(bono.createdAt),
      createdAtValue: bono.createdAt.getTime(),
      articuloId: bono.productId,
      type: "bonificacion",
      reference: bono.invoiceFolio || formatBonificacionFolio(bono.folio),
      detail: [bono.supplier?.name, bono.presentationLabel, bono.comment]
        .filter(Boolean)
        .join(" · "),
      qtyDelta: qtyInBase.toNumber(),
      userName: userLabel(bono.createdBy),
      href: `/bonificaciones/${bono.folio}`,
    });
  }

  for (const entry of wasteEntries) {
    const type: KardexType =
      entry.concept === "SERVICIO"
        ? "servicio"
        : entry.concept === "PERSONAL"
          ? "personal"
          : entry.concept === "PRUEBAS"
            ? "pruebas"
            : "merma";
    const comun = {
      id: `merma-${entry.id}`,
      dateValue: entry.date.getTime(),
      dateLabel: dateLabelOf(entry.date),
      timeLabel: timeLabelOf(entry.createdAt),
      createdAtValue: entry.createdAt.getTime(),
      type,
      reference: "",
      detail: entry.comment ?? "",
      userName: userLabel(entry.createdBy),
      href: "/waste",
    };
    if (entry.productId) {
      const product = productById.get(entry.productId);
      if (!product) continue;
      let qtyInBase: Decimal;
      try {
        qtyInBase = convertQty(
          entry.quantity,
          entry.unit as UnitValue,
          product.baseUnit as UnitValue,
        );
      } catch {
        continue;
      }
      pushProducto({ ...comun, articuloId: entry.productId, qtyDelta: -qtyInBase.toNumber() });
    } else if (entry.subRecipeId) {
      const qty = enUnidadDeSubreceta(entry.subRecipeId, entry.quantity, entry.unit);
      if (qty === null) continue;
      pushSubreceta({ ...comun, articuloId: entry.subRecipeId, qtyDelta: -qty });
    }
  }

  for (const item of requisicionesOut) {
    const comun = {
      id: `reqout-${item.id}`,
      dateValue: item.requisicion.date.getTime(),
      dateLabel: dateLabelOf(item.requisicion.date),
      timeLabel: timeLabelOf(item.requisicion.createdAt),
      createdAtValue: item.requisicion.createdAt.getTime(),
      type: "requisicion_salida" as const,
      reference: formatRequisicionFolio(item.requisicion.folio),
      // Un traspaso de la sucursal a si misma dice "A LA MAR" estando en LA MAR, que no explica
      // nada. Lo que se movio es el almacen, asi que es el almacen el que se nombra.
      detail:
        item.requisicion.fromSucursalId === item.requisicion.toSucursalId
          ? `Al almacen ${item.destWarehouse?.name ?? "destino"}`
          : `A ${item.requisicion.toSucursal.name}`,
      userName: userLabel(item.requisicion.createdBy),
      href: `/requisitions/${item.requisicionId}`,
    };
    if (item.productId) {
      const product = productById.get(item.productId);
      if (!product) continue;
      let qtyInBase: Decimal;
      try {
        qtyInBase = convertQty(item.quantity, item.unit as UnitValue, product.baseUnit as UnitValue);
      } catch {
        continue;
      }
      pushProducto({ ...comun, articuloId: item.productId, qtyDelta: -qtyInBase.toNumber() });
    } else if (item.subRecipeId) {
      const qty = enUnidadDeSubreceta(item.subRecipeId, item.quantity, item.unit);
      if (qty === null) continue;
      pushSubreceta({ ...comun, articuloId: item.subRecipeId, qtyDelta: -qty });
    }
  }

  for (const item of requisicionesIn) {
    const comun = {
      id: `reqin-${item.id}`,
      dateValue: item.requisicion.date.getTime(),
      dateLabel: dateLabelOf(item.requisicion.date),
      timeLabel: timeLabelOf(item.requisicion.createdAt),
      createdAtValue: item.requisicion.createdAt.getTime(),
      type: "requisicion_entrada" as const,
      reference: formatRequisicionFolio(item.requisicion.folio),
      detail:
        item.requisicion.fromSucursalId === item.requisicion.toSucursalId
          ? `Del almacen ${item.warehouse?.name ?? "origen"}`
          : `De ${item.requisicion.fromSucursal.name}`,
      userName: userLabel(item.requisicion.createdBy),
      href: `/requisitions/${item.requisicionId}`,
    };
    if (item.productId) {
      const product = productById.get(item.productId);
      if (!product) continue;
      let qtyInBase: Decimal;
      try {
        qtyInBase = convertQty(item.quantity, item.unit as UnitValue, product.baseUnit as UnitValue);
      } catch {
        continue;
      }
      pushProducto({ ...comun, articuloId: item.productId, qtyDelta: qtyInBase.toNumber() });
    } else if (item.destSubRecipeId) {
      const qty = enUnidadDeSubreceta(item.destSubRecipeId, item.quantity, item.unit);
      if (qty === null) continue;
      pushSubreceta({ ...comun, articuloId: item.destSubRecipeId, qtyDelta: qty });
    }
  }

  for (const entry of transformaciones) {
    const comun = {
      id: `transout-${entry.id}`,
      dateValue: entry.date.getTime(),
      dateLabel: dateLabelOf(entry.date),
      timeLabel: timeLabelOf(entry.createdAt),
      createdAtValue: entry.createdAt.getTime(),
      type: "transformacion_salida" as const,
      reference: formatPortioningFolio(entry.folio),
      detail: entry.comment ?? "",
      qtyDelta: -Number(entry.initialQty),
      userName: userLabel(entry.createdBy),
      href: "/portioning",
    };
    if (entry.subRecipeId) {
      pushSubreceta({ ...comun, articuloId: entry.subRecipeId });
    } else if (entry.productId) {
      pushProducto({ ...comun, articuloId: entry.productId });
    }
  }

  for (const output of salidasDeTransformacion) {
    const comun = {
      id: `transin-${output.id}`,
      dateValue: output.portioningEntry.date.getTime(),
      dateLabel: dateLabelOf(output.portioningEntry.date),
      timeLabel: timeLabelOf(output.portioningEntry.createdAt),
      createdAtValue: output.portioningEntry.createdAt.getTime(),
      type: "transformacion_entrada" as const,
      reference: formatPortioningFolio(output.portioningEntry.folio),
      detail: `De ${origenDe(output.portioningEntry).nombre}`,
      userName: userLabel(output.portioningEntry.createdBy),
      href: "/portioning",
    };
    if (output.productId) {
      pushProducto({ ...comun, articuloId: output.productId, qtyDelta: Number(output.qty ?? 0) });
    } else if (output.recipeId) {
      // Transformaciones viejas, de cuando una porcion era una receta. Siguen siendo
      // inventario que entro: esconderlas dejaria el saldo de esa subreceta corto para siempre.
      pushSubreceta({
        ...comun,
        articuloId: output.recipeId,
        qtyDelta: Number(output.qty ?? output.portions ?? 0),
      });
    }
  }

  for (const entry of producciones) {
    // La subreceta producida ENTRA al inventario. Esto faltaba por completo: se descontaban los
    // insumos y lo producido no aparecia en ningun lado, asi que una salsa solo podia salir.
    if (!filtroProducto) {
      pushSubreceta({
        id: `prodin-${entry.id}`,
        dateValue: entry.date.getTime(),
        dateLabel: dateLabelOf(entry.date),
        timeLabel: timeLabelOf(entry.createdAt),
        createdAtValue: entry.createdAt.getTime(),
        articuloId: entry.subRecipeId,
        type: "produccion_entrada",
        reference: "",
        detail: entry.comment ?? "",
        qtyDelta: Number(entry.quantity),
        userName: userLabel(entry.createdBy),
        href: "/production",
      });
    }

    const usage = safeUsage(entry.subRecipeId, graph, entry.date);
    if (!usage) continue;
    const comun = {
      dateValue: entry.date.getTime(),
      dateLabel: dateLabelOf(entry.date),
      timeLabel: timeLabelOf(entry.createdAt),
      createdAtValue: entry.createdAt.getTime(),
      type: "produccion_salida" as const,
      reference: "",
      detail: `${Number(entry.quantity).toLocaleString("es-MX")} x ${entry.subRecipe.name}`,
      userName: userLabel(entry.createdBy),
      href: "/production",
    };
    for (const [usedProductId, perUnit] of usage.products) {
      if (filtroSubreceta || (filtroProducto && usedProductId !== filtroProducto)) continue;
      if (perUnit.isZero()) continue;
      pushProducto({
        ...comun,
        id: `prod-${entry.id}-${usedProductId}`,
        articuloId: usedProductId,
        qtyDelta: -perUnit.times(entry.quantity).toNumber(),
      });
    }
    // Una subreceta hecha con otra subreceta descuenta esa otra. Mismo criterio de un solo
    // nivel que ya usaban los productos: lo de mas abajo salio cuando se produjo.
    for (const [usedSubId, perUnit] of usage.subRecipes) {
      if (filtroProducto || (filtroSubreceta && usedSubId !== filtroSubreceta)) continue;
      if (perUnit.isZero()) continue;
      pushSubreceta({
        ...comun,
        id: `prodsub-${entry.id}-${usedSubId}`,
        articuloId: usedSubId,
        qtyDelta: -perUnit.times(entry.quantity).toNumber(),
      });
    }
  }

  // Las ventas se juntan por articulo y por dia: un dia son cientos de platillos y cada uno
  // toca varios articulos, asi que renglon por platillo volveria el kardex ilegible. El detalle
  // por platillo vive en la venta de ese dia.
  type VentaAgg = {
    qty: Decimal;
    platillos: Decimal;
    tipo: "producto" | "subreceta";
    articuloId: string;
    date: Date;
    createdAt: Date;
    usuarios: Set<string>;
  };
  const ventasPorArticuloYDia = new Map<string, VentaAgg>();
  const acumularVenta = (
    tipo: "producto" | "subreceta",
    id: string,
    cantidad: Decimal,
    sale: (typeof sales)[number],
  ) => {
    const key = `${tipo}:${id}:${sale.date.getTime()}`;
    const actual = ventasPorArticuloYDia.get(key) ?? {
      qty: new Decimal(0),
      platillos: new Decimal(0),
      tipo,
      articuloId: id,
      date: sale.date,
      createdAt: sale.createdAt,
      usuarios: new Set<string>(),
    };
    actual.qty = actual.qty.plus(cantidad);
    actual.platillos = actual.platillos.plus(sale.quantitySold);
    if (sale.createdAt > actual.createdAt) actual.createdAt = sale.createdAt;
    const usuario = userLabel(sale.createdBy);
    if (usuario) actual.usuarios.add(usuario);
    ventasPorArticuloYDia.set(key, actual);
  };

  for (const sale of sales) {
    const usage = safeUsage(sale.recipeId, graph, sale.date);
    if (!usage) continue;
    for (const [usedProductId, perUnit] of usage.products) {
      if (filtroSubreceta || (filtroProducto && usedProductId !== filtroProducto)) continue;
      if (perUnit.isZero()) continue;
      acumularVenta("producto", usedProductId, perUnit.times(sale.quantitySold), sale);
    }
    // Vender un platillo que lleva salsa descuenta la salsa. Antes solo bajaban los productos
    // del platillo y la salsa se quedaba en el inventario para siempre.
    for (const [usedSubId, perUnit] of usage.subRecipes) {
      if (filtroProducto || (filtroSubreceta && usedSubId !== filtroSubreceta)) continue;
      if (perUnit.isZero()) continue;
      acumularVenta("subreceta", usedSubId, perUnit.times(sale.quantitySold), sale);
    }
  }

  for (const [key, venta] of ventasPorArticuloYDia) {
    const fila = {
      id: `venta-${key}`,
      dateValue: venta.date.getTime(),
      dateLabel: dateLabelOf(venta.date),
      timeLabel: timeLabelOf(venta.createdAt),
      createdAtValue: venta.createdAt.getTime(),
      articuloId: venta.articuloId,
      type: "venta" as const,
      reference: "",
      detail: `${venta.platillos.toNumber().toLocaleString("es-MX", { maximumFractionDigits: 2 })} platillos vendidos`,
      qtyDelta: -venta.qty.toNumber(),
      userName:
        venta.usuarios.size === 1 ? [...venta.usuarios][0] : venta.usuarios.size > 1 ? "Varios" : null,
      href: "/sales",
    };
    if (venta.tipo === "producto") pushProducto(fila);
    else pushSubreceta(fila);
  }

  return ordenarKardex(rows);
}

/**
 * El orden del kardex: por fecha, y dentro del dia por cuando se capturo.
 *
 * Es una funcion aparte porque hay dos caminos que lo necesitan: el normal y el de quien esta
 * restringida a unos almacenes, donde los renglones llegan en pedazos --uno por almacen-- y
 * pegarlos nada mas dejaria el kardex ordenado por almacen y luego por fecha.
 */
function ordenarKardex(rows: KardexRow[]): KardexRow[] {
  return rows.sort(
    (a, b) =>
      a.dateValue - b.dateValue ||
      a.createdAtValue - b.createdAtValue ||
      a.articuloNombre.localeCompare(b.articuloNombre),
  );
}

export function filterKardexRows(
  rows: KardexRow[],
  filters: { search: string; folio: string; user: string; type: string },
): KardexRow[] {
  const search = filters.search.trim().toLowerCase();
  const folio = filters.folio.trim().toLowerCase();
  const usuario = filters.user.trim().toLowerCase();

  return rows.filter((row) => {
    if (filters.type && row.type !== filters.type) return false;
    if (folio && !row.reference.toLowerCase().includes(folio)) return false;
    if (usuario && (row.userName ?? "").toLowerCase() !== usuario) return false;
    if (search) {
      const texto = [row.articuloNombre, row.reference, row.detail, row.userName ?? "", row.typeLabel]
        .join(" ")
        .toLowerCase();
      if (!texto.includes(search)) return false;
    }
    return true;
  });
}

export function computeKardexTotals(rows: KardexRow[]): KardexTotals {
  let entradas = 0;
  let salidas = 0;
  const porTipo = new Map<KardexType, number>();
  for (const row of rows) {
    if (row.qtyDelta >= 0) entradas += row.qtyDelta;
    else salidas += -row.qtyDelta;
    porTipo.set(row.type, (porTipo.get(row.type) ?? 0) + row.qtyDelta);
  }
  return {
    entradas,
    salidas,
    porTipo: [...porTipo.entries()]
      .map(([type, qty]) => ({ type, label: KARDEX_TYPE_LABELS[type], qty }))
      .sort((a, b) => Math.abs(b.qty) - Math.abs(a.qty)),
  };
}

export type KardexOpening = {
  qty: number;
  /** De donde sale ese saldo: del ultimo conteo, o de arrastrar los movimientos desde el inicio. */
  basisLabel: string;
};

/**
 * Con cuanto empezo el periodo un articulo (producto o subreceta).
 *
 * Se parte del ultimo conteo fisico anterior a la fecha inicial y se le suman los movimientos
 * que hubo entre ese conteo y el inicio del periodo. Si nunca se ha contado, se arrastra todo
 * desde el primer movimiento registrado, y se dice, porque ese numero vale mucho menos.
 */
export async function computeKardexOpening(
  organizationId: string,
  sucursalId: string,
  articuloId: string,
  dateFrom: string,
  opciones: {
    /** Un solo almacen. Sin esto se suman todos los que esa persona puede ver. */
    warehouseId?: string | null;
    /** Ver lib/almacenes/permiso.ts. */
    visibles?: AlmacenesVisibles;
  } = {},
  /** Ver loadKardexRows: se recibe de afuera para poder probar dentro de una transaccion. */
  cliente: Cliente = prisma,
): Promise<KardexOpening> {
  if (!dateFrom) return { qty: 0, basisLabel: "Sin fecha inicial" };

  // Por la misma razon que en computeInventarioAlCorte: el saldo inicial cuelga del ultimo
  // conteo, y un conteo es de un almacen. Sin repartir, contar la panaderia le cambiaria el
  // saldo inicial a la operacion.
  const cajones = await cajonesDeLectura(
    organizationId,
    sucursalId,
    opciones.warehouseId,
    cliente,
    opciones.visibles,
  );
  if (cajones.length === 1) {
    return aperturaDeUnAlmacen(organizationId, sucursalId, articuloId, dateFrom, cajones[0], cliente);
  }

  const partes = await Promise.all(
    cajones.map((c) =>
      aperturaDeUnAlmacen(organizationId, sucursalId, articuloId, dateFrom, c, cliente),
    ),
  );
  return {
    qty: partes.reduce((suma, p) => suma + p.qty, 0),
    basisLabel: "Conteo mas reciente de cada almacen mas sus movimientos",
  };
}

/** El saldo inicial de un articulo en UN almacen (o en el cajon de los que no dicen de cual). */
async function aperturaDeUnAlmacen(
  organizationId: string,
  sucursalId: string,
  articuloId: string,
  dateFrom: string,
  almacen: AlmacenDeLectura,
  cliente: Cliente,
): Promise<KardexOpening> {
  const inicio = new Date(`${dateFrom}T00:00:00.000Z`);

  const conteo = await cliente.inventoryCount.findFirst({
    // Mirando un almacen, el punto de partida es el ultimo conteo DE ESE ALMACEN. Tomar el de
    // la sucursal entera le daria a la panaderia el saldo de la operacion.
    where: { sucursalId, date: { lt: inicio }, AND: [dondeElAlmacen(almacen)] },
    orderBy: { date: "desc" },
    // El conteo guarda productos y subrecetas en la misma tabla: el renglon es el que apunte
    // a este articulo, por el lado que sea.
    include: {
      items: { where: { OR: [{ productId: articuloId }, { subRecipeId: articuloId }] } },
    },
  });

  const desde = conteo ? conteo.date : null;
  const base = conteo ? Number(conteo.items[0]?.quantity ?? 0) : 0;

  // Los movimientos del mismo dia del conteo ya estan reflejados en lo contado, asi que se
  // arranca del dia siguiente.
  const desdeLabel = desde
    ? new Date(desde.getTime() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
    : "";
  const hastaLabel = new Date(inicio.getTime() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  if (desdeLabel && desdeLabel > hastaLabel) {
    return {
      qty: base,
      basisLabel: `Conteo del ${desde!.toLocaleDateString("es-MX", { timeZone: "UTC" })}`,
    };
  }

  const movimientos = await loadKardexRows(
    organizationId,
    sucursalId,
    {
      articuloId,
      dateFrom: desdeLabel || "2000-01-01",
      dateTo: hastaLabel,
      almacen,
    },
    cliente,
  );
  const qty = movimientos.reduce((sum, row) => sum + row.qtyDelta, base);

  return {
    qty,
    basisLabel: desde
      ? `Conteo del ${desde.toLocaleDateString("es-MX", { timeZone: "UTC" })} mas sus movimientos`
      : "Sin conteo previo: arrastre de todos los movimientos",
  };
}

/**
 * Inventario teorico de TODOS los productos a una fecha.
 *
 * Es el mismo razonamiento que computeKardexOpening pero para el catalogo entero: se parte del
 * ultimo conteo fisico hasta esa fecha y se le suman los movimientos posteriores. No sustituye
 * a un conteo —es lo que el sistema cree que hay, no lo que hay—, y esa es justo su utilidad:
 * comparado contra un conteo real, la diferencia es la merma que nadie registro.
 *
 * Los movimientos del mismo dia del conteo ya estan dentro de lo contado, asi que se arranca
 * del dia siguiente. Es el mismo corte que usa el resto de la app.
 */
export async function computeInventarioAlCorte(
  organizationId: string,
  sucursalId: string,
  fecha: string,
  /**
   * Con `catalogoCompleto` salen tambien los articulos en cero: los que nunca se contaron y
   * nunca se movieron. El kardex no los quiere -ahi estorban, porque la pregunta es que paso-
   * pero una pantalla de Existencias si: "cuanto tengo de X" tiene que poder contestarse
   * "cero", y no con el articulo ausente de la lista.
   *
   * Cuando se pide, se recorta a lo que de verdad se almacena, con el mismo criterio de la
   * hoja de conteo: sin los gastos ni las categorias marcadas como que no se cuentan. Listar
   * el gas y las servilletas en cero no es completitud, es ruido.
   */
  opciones: {
    catalogoCompleto?: boolean;
    /** Un solo almacen. Sin esto se suman todos los que esa persona puede ver. */
    warehouseId?: string | null;
    /** Ver lib/almacenes/permiso.ts. */
    visibles?: AlmacenesVisibles;
  } = {},
  /** Ver loadKardexRows: se recibe de afuera para poder probar dentro de una transaccion. */
  cliente: Cliente = prisma,
): Promise<InventarioAlCorte> {
  const cajones = await cajonesDeLectura(
    organizationId,
    sucursalId,
    opciones.warehouseId,
    cliente,
    opciones.visibles,
  );

  // Un solo cajon es el camino de siempre, sin costo extra ni suma: es el caso de una sucursal
  // sin almacenes y el de una con un solo almacen por omision, o sea casi todas.
  if (cajones.length === 1) {
    return corteDeUnAlmacen(organizationId, sucursalId, fecha, cajones[0], opciones, cliente);
  }

  const partes = await Promise.all(
    cajones.map((c) => corteDeUnAlmacen(organizationId, sucursalId, fecha, c, opciones, cliente)),
  );
  return sumarCortes(partes);
}

/**
 * Suma los pedazos de una sucursal repartida en varios almacenes.
 *
 * Se suman las cantidades y el valor, nunca el costo unitario: el costo es del producto en esa
 * sucursal, el mismo en todos sus almacenes, asi que sumarlo lo multiplicaria por el numero de
 * almacenes. Se toma el primero que no venga en cero.
 */
function sumarCortes(partes: InventarioAlCorte[]): InventarioAlCorte {
  const porArticulo = new Map<string, CorteRow>();
  for (const parte of partes) {
    for (const r of parte.rows) {
      const k = `${r.articuloTipo}:${r.articuloId}`;
      const ya = porArticulo.get(k);
      if (!ya) {
        porArticulo.set(k, { ...r });
        continue;
      }
      ya.base += r.base;
      ya.movimientos += r.movimientos;
      ya.saldo += r.saldo;
      if (ya.unitCost === 0 && r.unitCost !== 0) ya.unitCost = r.unitCost;
      ya.valor += r.valor;
    }
  }

  const rows = [...porArticulo.values()].sort((a, b) =>
    a.articuloNombre.localeCompare(b.articuloNombre, "es"),
  );
  return {
    rows,
    basisLabel: "Conteo mas reciente de cada almacen",
    // Basta con que a UN almacen le falte conteo para que el total sea en parte arrastre. Decir
    // que si hay conteo porque uno de tres lo tiene seria dar por firme un numero que no lo es.
    sinConteo: partes.some((p) => p.sinConteo),
    totalValor: rows.reduce((suma, r) => suma + r.valor, 0),
  };
}

/** El inventario teorico de UN almacen (o del cajon de los que no dicen de cual). */
async function corteDeUnAlmacen(
  organizationId: string,
  sucursalId: string,
  fecha: string,
  almacen: AlmacenDeLectura,
  opciones: { catalogoCompleto?: boolean },
  cliente: Cliente,
): Promise<InventarioAlCorte> {
  const corte = new Date(`${fecha}T00:00:00.000Z`);
  const { catalogoCompleto = false } = opciones;

  const [conteo, productos, subrecetas, graph] = await Promise.all([
    cliente.inventoryCount.findFirst({
      // El ancla de todo el calculo. Mirando un almacen tiene que ser el conteo DE ESE
      // ALMACEN: es lo que le da a cada uno su propio punto de partida y lo que hace que un
      // almacen nuevo arranque de verdad en cero en vez de heredar la existencia de al lado.
      where: { sucursalId, date: { lte: corte }, AND: [dondeElAlmacen(almacen)] },
      orderBy: { date: "desc" },
      include: { items: true },
    }),
    cliente.product.findMany({
      where: {
        organizationId,
        archivedAt: null,
        ...(catalogoCompleto
          ? {
              OR: [
                // Sin categoria se cuenta: no hay forma de saber que no se inventaria.
                { categoryId: null },
                { category: { isInventoriable: true, isExpense: false } },
              ],
            }
          : {}),
      },
      orderBy: { name: "asc" },
      select: { id: true, name: true, baseUnit: true },
    }),
    // Las subrecetas tienen inventario propio y se cuentan igual que un producto. Las que son
    // platillo de menu no: un PLU no se almacena, se arma al momento de servirlo.
    cliente.recipe.findMany({
      where: { organizationId, archivedAt: null, isMenuItem: false },
      orderBy: { name: "asc" },
      select: { id: true, name: true, yieldUnit: true, yieldQty: true },
    }),
    loadOrgRecipeGraph(organizationId, sucursalId, { conHistorial: true }, cliente),
  ]);

  // Las claves llevan prefijo porque un id de producto y uno de subreceta viven en el mismo
  // mapa y nada garantiza que no choquen.
  const clave = (tipo: ArticuloTipo, id: string) => `${tipo}:${id}`;

  const base = new Map<string, number>();
  if (conteo) {
    for (const item of conteo.items) {
      if (item.productId) base.set(clave("producto", item.productId), Number(item.quantity));
      else if (item.subRecipeId) {
        base.set(clave("subreceta", item.subRecipeId), Number(item.quantity));
      }
    }
  }

  const desde = conteo
    ? new Date(conteo.date.getTime() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
    : "2000-01-01";

  // Si el conteo es posterior a la fecha de corte no puede pasar (se filtro con lte), pero el
  // dia siguiente si puede rebasarla: un conteo levantado justo el dia del corte no deja
  // movimientos que sumar.
  const movimientos =
    desde > fecha
      ? []
      : await loadKardexRows(
          organizationId,
          sucursalId,
          { dateFrom: desde, dateTo: fecha, almacen },
          cliente,
        );

  const delta = new Map<string, number>();
  for (const row of movimientos) {
    const k = clave(row.articuloTipo, row.articuloId);
    delta.set(k, (delta.get(k) ?? 0) + row.qtyDelta);
  }

  const costos = await getSucursalProductCosts(
    sucursalId,
    productos.map((p) => p.id),
    null,
    cliente,
  );

  const rows: CorteRow[] = [];

  /** Un articulo que nunca se conto y nunca se movio no participa en este almacen. */
  const agregar = (
    tipo: ArticuloTipo,
    id: string,
    nombre: string,
    unitLabel: string,
    unitCost: number,
  ) => {
    const b = base.get(clave(tipo, id)) ?? 0;
    const m = delta.get(clave(tipo, id)) ?? 0;
    if (b === 0 && m === 0 && !catalogoCompleto) return;
    const saldo = b + m;
    rows.push({
      articuloId: id,
      articuloTipo: tipo,
      articuloNombre: nombre,
      unitLabel,
      base: b,
      movimientos: m,
      saldo,
      unitCost,
      valor: saldo * unitCost,
    });
  };

  for (const producto of productos) {
    agregar(
      "producto",
      producto.id,
      producto.name,
      UNIT_LABELS[producto.baseUnit as UnitValue],
      costos.get(producto.id)?.toNumber() ?? 0,
    );
  }

  const memo = new Map<string, Decimal>();
  for (const receta of subrecetas) {
    // getRecipeCost devuelve el costo del RENDIMIENTO COMPLETO; el inventario se lleva por
    // unidad de ese rendimiento, asi que hay que dividir.
    let unitCost = 0;
    try {
      const yieldQty = new Decimal(receta.yieldQty);
      unitCost = yieldQty.isZero()
        ? 0
        : getRecipeCost(receta.id, graph, memo).dividedBy(yieldQty).toNumber();
    } catch {
      unitCost = 0;
    }
    agregar(
      "subreceta",
      receta.id,
      receta.name,
      UNIT_LABELS[receta.yieldUnit as UnitValue],
      unitCost,
    );
  }

  rows.sort((a, b) => a.articuloNombre.localeCompare(b.articuloNombre, "es"));

  return {
    rows,
    basisLabel: conteo
      ? `Conteo del ${conteo.date.toLocaleDateString("es-MX", { timeZone: "UTC" })}`
      : "Sin conteo previo: arrastrado desde el primer movimiento",
    sinConteo: !conteo,
    totalValor: rows.reduce((suma, r) => suma + r.valor, 0),
  };
}
