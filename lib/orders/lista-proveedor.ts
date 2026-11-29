import Decimal from "decimal.js";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";
import type { UnitValue } from "@/lib/units";

/**
 * La memoria de lo que se le pide a cada proveedor.
 *
 * Pedir es una rutina: las mismas veinte cosas al mismo proveedor cada semana. Hacer que
 * alguien las teclee completas cada vez es la razon por la que los pedidos acaban en WhatsApp
 * y despues nadie sabe que se pidio. Aqui la lista se guarda sola con cada pedido y la
 * siguiente vez basta con elegir al proveedor.
 *
 * La primera vez no hay lista guardada todavia, asi que se arma de lo que ya se le compro: el
 * historial de compras a ese proveedor es la mejor adivinanza posible, y es gratis.
 */

export type OpcionPresentacion = { id: string; label: string; quantity: string; unit: UnitValue };

export type SugerenciaDeProducto = {
  productId: string;
  nombre: string;
  baseUnit: UnitValue;
  presentaciones: OpcionPresentacion[];
  /** En unidad base, como se guarda el renglon del pedido. */
  cantidadSugerida: string;
  presentacionSugerida: string | null;
  /** El codigo con que el proveedor maneja el producto, si ya se capturo alguna vez. */
  codigoProveedor: string | null;
  /** Por unidad base, de la ultima compra a este proveedor. Null si nunca se le ha comprado. */
  precioSugerido: string | null;
  /** Ya estaba en la lista guardada (contra: lo propuso el historial). */
  enLista: boolean;
  vecesPedido: number;
  ultimaVez: Date | null;
};

export type ListaDeProveedor = {
  sugerencias: SugerenciaDeProducto[];
  /** De donde salio lo que se esta mostrando, para poder decirlo en pantalla. */
  origen: "lista" | "historial" | "vacio";
};

type ProductoConPresentaciones = Prisma.ProductGetPayload<{ include: { presentations: true } }>;

/** Las formas en que se puede pedir un producto: su presentacion fija y las que tenga con nombre. */
export function presentacionesDe(product: ProductoConPresentaciones): OpcionPresentacion[] {
  const opciones: OpcionPresentacion[] = [];
  if (product.presentationUnitLabel && product.presentationUnitQty) {
    opciones.push({
      id: "legacy",
      label: product.presentationUnitLabel,
      quantity: product.presentationUnitQty.toString(),
      unit: product.baseUnit as UnitValue,
    });
  }
  for (const p of product.presentations) {
    opciones.push({
      id: p.id,
      label: p.label,
      quantity: p.quantity.toString(),
      unit: p.unit as UnitValue,
    });
  }
  return opciones;
}

/**
 * Lo ultimo que ese proveedor cobro por cada producto, por unidad base.
 *
 * Es lo que se le pone a la orden como precio esperado. No es el costo del catalogo: el costo
 * promedia a todos los proveedores, y a quien le vas a reclamar si llega mas caro es a este.
 */
export async function ultimosPreciosDe(
  sucursalId: string,
  supplierId: string,
  productIds: string[],
): Promise<Map<string, string>> {
  if (productIds.length === 0) return new Map();
  const compras = await prisma.purchase.findMany({
    where: { sucursalId, supplierId, productId: { in: productIds } },
    orderBy: [{ purchaseDate: "desc" }, { createdAt: "desc" }],
    select: { productId: true, computedUnitCost: true },
  });
  const precios = new Map<string, string>();
  for (const compra of compras) {
    // findMany viene de la mas reciente a la mas vieja: la primera que aparece de cada
    // producto es la ultima que se le compro.
    if (!precios.has(compra.productId)) {
      precios.set(compra.productId, new Decimal(compra.computedUnitCost.toString()).toDecimalPlaces(4).toString());
    }
  }
  return precios;
}

export async function cargarListaDeProveedor(
  organizationId: string,
  sucursalId: string,
  supplierId: string,
): Promise<ListaDeProveedor> {
  const lineas = await prisma.supplierOrderLine.findMany({
    where: { sucursalId, supplierId },
    orderBy: [{ sortOrder: "asc" }, { lastOrderedAt: "desc" }],
    include: { product: { include: { presentations: true } } },
  });

  if (lineas.length > 0) {
    const vivas = lineas.filter((l) => l.product.archivedAt === null);
    const precios = await ultimosPreciosDe(sucursalId, supplierId, vivas.map((l) => l.productId));
    return {
      origen: "lista",
      sugerencias: vivas.map((l) => ({
        productId: l.productId,
        nombre: l.product.name,
        baseUnit: l.product.baseUnit as UnitValue,
        presentaciones: presentacionesDe(l.product),
        cantidadSugerida: l.defaultQuantity ? l.defaultQuantity.toString() : "",
        presentacionSugerida: l.presentationLabel,
        codigoProveedor: l.supplierCode,
        precioSugerido: precios.get(l.productId) ?? null,
        enLista: true,
        vecesPedido: l.timesOrdered,
        ultimaVez: l.lastOrderedAt,
      })),
    };
  }

  // Sin lista guardada: se propone lo que ya se le ha comprado. Se mira un ano hacia atras
  // porque un proveedor al que no se le compra desde hace mas que eso ya no es el mismo
  // proveedor, y arrastrar su catalogo viejo seria ruido.
  const haceUnAno = new Date();
  haceUnAno.setFullYear(haceUnAno.getFullYear() - 1);

  const compras = await prisma.purchase.findMany({
    where: { sucursalId, supplierId, purchaseDate: { gte: haceUnAno } },
    orderBy: [{ purchaseDate: "desc" }, { createdAt: "desc" }],
    select: {
      productId: true,
      presentationLabel: true,
      presentationQty: true,
      purchaseDate: true,
      computedUnitCost: true,
      product: { select: { baseUnit: true, archivedAt: true } },
    },
  });
  if (compras.length === 0) return { origen: "vacio", sugerencias: [] };

  type Acumulado = { veces: number; ultima: Date; cantidad: string; etiqueta: string; precio: string };
  const porProducto = new Map<string, Acumulado>();
  for (const compra of compras) {
    if (compra.product.archivedAt) continue;
    const previo = porProducto.get(compra.productId);
    if (previo) {
      previo.veces += 1;
      continue;
    }
    porProducto.set(compra.productId, {
      veces: 1,
      ultima: compra.purchaseDate,
      cantidad: new Decimal(compra.presentationQty.toString()).toString(),
      etiqueta: compra.presentationLabel,
      precio: new Decimal(compra.computedUnitCost.toString()).toDecimalPlaces(4).toString(),
    });
  }

  const productos = await prisma.product.findMany({
    where: { id: { in: [...porProducto.keys()] }, organizationId, archivedAt: null },
    include: { presentations: true },
  });

  const sugerencias = productos
    .map((product) => {
      const acumulado = porProducto.get(product.id)!;
      return {
        productId: product.id,
        nombre: product.name,
        baseUnit: product.baseUnit as UnitValue,
        presentaciones: presentacionesDe(product),
        cantidadSugerida: acumulado.cantidad,
        presentacionSugerida: acumulado.etiqueta,
        codigoProveedor: null,
        precioSugerido: acumulado.precio,
        enLista: false,
        vecesPedido: acumulado.veces,
        ultimaVez: acumulado.ultima,
      };
    })
    // Lo que mas se le compra, primero: es lo que mas probablemente se vuelva a pedir.
    .sort((a, b) => b.vecesPedido - a.vecesPedido || a.nombre.localeCompare(b.nombre, "es"));

  return { origen: "historial", sugerencias };
}

type Cliente = Prisma.TransactionClient | typeof prisma;

/**
 * Guarda en la lista del proveedor lo que acaba de pedirse.
 *
 * Nunca quita nada: un producto que esta vez no se pidio sigue siendo algo que se le compra a
 * ese proveedor. Sacarlo de la lista es una decision explicita, no el efecto secundario de un
 * pedido en el que no tocaba pedirlo.
 */
export async function recordarEnLista(
  cliente: Cliente,
  datos: {
    organizationId: string;
    sucursalId: string;
    supplierId: string;
    items: { productId: string; quantity: string; presentationLabel: string; supplierCode: string | null }[];
  },
): Promise<void> {
  if (datos.items.length === 0) return;

  try {
    const existentes = await cliente.supplierOrderLine.findMany({
      where: {
        sucursalId: datos.sucursalId,
        supplierId: datos.supplierId,
        productId: { in: datos.items.map((i) => i.productId) },
      },
      select: { id: true, productId: true, timesOrdered: true },
    });
    const porProducto = new Map(existentes.map((e) => [e.productId, e]));
    const ahora = new Date();

    const nuevos: Prisma.SupplierOrderLineCreateManyInput[] = [];
    for (const item of datos.items) {
      const existente = porProducto.get(item.productId);
      if (existente) {
        await cliente.supplierOrderLine.update({
          where: { id: existente.id },
          data: {
            defaultQuantity: item.quantity,
            presentationLabel: item.presentationLabel || null,
            // Un codigo en blanco es un pedido donde no se tecleo, no una orden de borrarlo: se
            // conserva el ultimo que si se supo. Para quitarlo se vacia en el renglon del pedido.
            ...(item.supplierCode ? { supplierCode: item.supplierCode } : {}),
            timesOrdered: existente.timesOrdered + 1,
            lastOrderedAt: ahora,
          },
        });
        continue;
      }
      nuevos.push({
        organizationId: datos.organizationId,
        sucursalId: datos.sucursalId,
        supplierId: datos.supplierId,
        productId: item.productId,
        defaultQuantity: item.quantity,
        presentationLabel: item.presentationLabel || null,
        supplierCode: item.supplierCode,
        timesOrdered: 1,
        lastOrderedAt: ahora,
      });
    }
    if (nuevos.length > 0) {
      await cliente.supplierOrderLine.createMany({ data: nuevos, skipDuplicates: true });
    }
  } catch (error) {
    // La lista es una comodidad, no el pedido. Si falla guardarla, el pedido ya quedo bien y
    // tirarlo por esto seria cambiar un estorbo por una perdida.
    console.error("No se pudo guardar la lista del proveedor:", error);
  }
}
