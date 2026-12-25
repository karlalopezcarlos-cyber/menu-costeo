/**
 * Que se ha vendido, consolidado y abierto en ingredientes.
 *
 * Esta hecho para la pregunta de la noche: "llevo aqui todo el dia, ¿que salio?". Por eso
 * incluye lo que va del dia corriendo aunque todavia no sea una venta cargada --si no, a las
 * 9 de la noche la pantalla estaria vacia, que es justo cuando se quiere ver-- y por eso manda
 * el que mas vendio y no una matriz de clasificacion como Ingenieria de menu.
 *
 * El costeo no se reimplementa: sale del mismo grafo de recetas que usan el kardex y el estado
 * de resultados, con la receta vigente EL DIA de la venta. Corregir una receta hoy no debe
 * mover lo que costo un platillo el mes pasado.
 */

import { Decimal } from "decimal.js";
import { prisma } from "@/lib/prisma";
import {
  getRecipeUsagePerUnit,
  loadOrgRecipeGraph,
  resolveRecipeCost,
  type RecipeGraph,
} from "@/lib/costing";
import { sinIva } from "@/lib/taxes";
import { normalize } from "@/lib/normalize";
import type { ArticuloTipo } from "@/lib/kardex-types";
import type { FilaDeReporte } from "@/lib/analytics/portal";

export interface IngredienteVendido {
  tipo: ArticuloTipo;
  id: string;
  nombre: string;
  unidad: string;
  /** Cuanto se consumio en todo el periodo por este platillo. */
  cantidad: number;
  /** Lo que costo esa cantidad. */
  costo: number;
}

export interface PlatilloVendido {
  recipeId: string;
  nombre: string;
  categoria: string | null;
  cantidad: number;
  /** Lo que entro por este platillo, segun la vista de IVA elegida. */
  dinero: number;
  precioPromedio: number;
  costo: number;
  margen: number;
  /** Porcentaje que representa su costo sobre lo que vendio. Null si no vendio dinero. */
  costoPct: number | null;
  /** No tiene ingredientes: su costo sale en cero y no es que sea pura ganancia. */
  sinReceta: boolean;
  /** Viene del dia corriendo y todavia no es una venta cargada. */
  provisional: boolean;
  ingredientes: IngredienteVendido[];
}

export interface QueSeVendio {
  platillos: PlatilloVendido[];
  totalDinero: number;
  totalCosto: number;
  totalPlatillos: number;
  /** Categorias presentes, para armar el filtro sin ofrecer callejones sin salida. */
  categorias: string[];
  /** Lo mirado es el dia corriendo y estos numeros todavia se mueven. */
  provisional: boolean;
  /** Hora de la bajada provisional que se esta usando. */
  bajadoEn: Date | null;
  /** Lo que vendio el punto de venta y Fondo no sabe que receta es: NO esta en los numeros. */
  sinEquivalencia: { nombre: string; cantidad: number; dinero: number }[];
}

/** Una venta, venga de donde venga: de DailySale o del reporte del dia corriendo. */
interface VentaCruda {
  recipeId: string;
  date: Date;
  cantidad: Decimal;
  /** Con impuestos, como se captura en Fondo. */
  importeBruto: Decimal;
}

/** Costo de una unidad de rendimiento de una subreceta. */
function costoUnitarioDeSubreceta(
  subRecipeId: string,
  graph: RecipeGraph,
  memo: Map<string, Decimal>,
  fecha: Date,
): Decimal {
  const receta = graph.recipes.get(subRecipeId);
  if (!receta || receta.yieldQty.isZero()) return new Decimal(0);
  try {
    const { total } = resolveRecipeCost(subRecipeId, graph, memo, fecha);
    return total.dividedBy(receta.yieldQty);
  } catch {
    // Una receta con un ciclo no debe tumbar la pantalla: ese ingrediente vale cero y el
    // platillo se marca como de costo incompleto por la via de sinReceta.
    return new Decimal(0);
  }
}

/**
 * Las ventas de un dia, cargadas si ya se cargaron y provisionales si el dia va corriendo.
 *
 * Nunca las dos: un dia ya cargado tiene su consumo en DailySale, y sumarle encima la descarga
 * contaria todo dos veces.
 */
async function ventasDelDia(
  sucursalId: string,
  desde: Date,
  hasta: Date,
): Promise<{
  ventas: VentaCruda[];
  provisional: boolean;
  bajadoEn: Date | null;
  sinEquivalencia: { nombre: string; cantidad: number; dinero: number }[];
}> {
  const cargadas = await prisma.dailySale.findMany({
    where: { sucursalId, date: { gte: desde, lte: hasta } },
    select: { recipeId: true, date: true, quantitySold: true, unitPrice: true },
  });

  const ventas: VentaCruda[] = cargadas.map((v) => ({
    recipeId: v.recipeId,
    date: v.date,
    cantidad: new Decimal(v.quantitySold),
    importeBruto: new Decimal(v.quantitySold).times(v.unitPrice),
  }));

  // Lo provisional solo aplica a UN dia: mirar un rango de varios y meterle el dia corriendo
  // mezclaria cerrado con a medias sin que se note.
  const unSoloDia = desde.getTime() === hasta.getTime();
  if (!unSoloDia) {
    return { ventas, provisional: false, bajadoEn: null, sinEquivalencia: [] };
  }

  const descarga = await prisma.analyticsDescarga.findUnique({
    where: { sucursalId_fecha: { sucursalId, fecha: desde } },
    select: { filas: true, estado: true, bajadaEn: true, renglones: true },
  });
  // PROCESADA quiere decir que ya es DailySale: lo de arriba ya lo trae.
  if (!descarga || descarga.estado !== "BAJADA" || descarga.renglones === 0) {
    return { ventas, provisional: false, bajadoEn: null, sinEquivalencia: [] };
  }

  const filas = descarga.filas as unknown as FilaDeReporte[];
  const alias = await prisma.dishAlias.findMany({
    where: { sucursalId, ignored: false, recipeId: { not: null } },
    select: { normalizedName: true, recipeId: true },
  });
  const recetaDe = new Map(alias.map((a) => [a.normalizedName, a.recipeId as string]));

  const sinEquivalencia: { nombre: string; cantidad: number; dinero: number }[] = [];
  const provisionales: VentaCruda[] = [];
  for (const f of filas) {
    if (f.unidades === 0) continue;
    const recipeId = recetaDe.get(normalize(f.descripcion));
    if (!recipeId) {
      sinEquivalencia.push({ nombre: f.descripcion, cantidad: f.unidades, dinero: f.total });
      continue;
    }
    provisionales.push({
      recipeId,
      date: desde,
      cantidad: new Decimal(f.unidades),
      importeBruto: new Decimal(f.total),
    });
  }

  return {
    // Si el dia ya tenia ventas cargadas, lo provisional no entra: estaria contando doble.
    ventas: ventas.length > 0 ? ventas : provisionales,
    provisional: ventas.length === 0,
    bajadoEn: ventas.length === 0 ? descarga.bajadaEn : null,
    sinEquivalencia: ventas.length === 0 ? sinEquivalencia : [],
  };
}

export async function computeQueSeVendio(
  organizationId: string,
  sucursalId: string,
  desde: Date,
  hasta: Date,
  ivaMode: "con" | "sin",
  ivaRate: number,
): Promise<QueSeVendio> {
  const [fuente, graph] = await Promise.all([
    ventasDelDia(sucursalId, desde, hasta),
    loadOrgRecipeGraph(organizationId, sucursalId, { conHistorial: true }),
  ]);
  const ventas = fuente.ventas;

  const recetas = await prisma.recipe.findMany({
    where: { id: { in: [...new Set(ventas.map((v) => v.recipeId))] } },
    select: { id: true, name: true, category: { select: { name: true } } },
  });
  const recetaPorId = new Map(recetas.map((r) => [r.id, r]));

  // Primero se junta por platillo. El dinero se suma renglon por renglon porque el precio pudo
  // cambiar dentro del periodo; promediarlo al final daria otro numero.
  type Agg = {
    nombre: string;
    categoria: string | null;
    cantidad: Decimal;
    dinero: Decimal;
    /** Consumo por articulo, acumulado con la receta vigente CADA dia. */
    porArticulo: Map<string, { tipo: ArticuloTipo; id: string; cantidad: Decimal; costo: Decimal }>;
    sinReceta: boolean;
  };
  const porPlatillo = new Map<string, Agg>();
  const memoCostos = new Map<string, Decimal>();

  for (const v of ventas) {
    const receta = recetaPorId.get(v.recipeId);
    const agg = porPlatillo.get(v.recipeId) ?? {
      nombre: receta?.name ?? "(receta borrada)",
      categoria: receta?.category?.name ?? null,
      cantidad: new Decimal(0),
      dinero: new Decimal(0),
      porArticulo: new Map(),
      sinReceta: true,
    };

    const cantidad = v.cantidad;
    const bruto = v.importeBruto;
    agg.cantidad = agg.cantidad.plus(cantidad);
    agg.dinero = agg.dinero.plus(ivaMode === "sin" ? sinIva(bruto, ivaRate) : bruto);

    let usage;
    try {
      usage = getRecipeUsagePerUnit(v.recipeId, graph, v.date);
    } catch {
      usage = null;
    }

    if (usage && (usage.products.size > 0 || usage.subRecipes.size > 0)) {
      agg.sinReceta = false;

      for (const [productId, perUnit] of usage.products) {
        if (perUnit.isZero()) continue;
        const clave = `producto:${productId}`;
        const previo = agg.porArticulo.get(clave) ?? {
          tipo: "producto" as const,
          id: productId,
          cantidad: new Decimal(0),
          costo: new Decimal(0),
        };
        const usado = perUnit.times(cantidad);
        previo.cantidad = previo.cantidad.plus(usado);
        previo.costo = previo.costo.plus(
          usado.times(graph.productCosts.get(productId) ?? new Decimal(0)),
        );
        agg.porArticulo.set(clave, previo);
      }

      for (const [subId, perUnit] of usage.subRecipes) {
        if (perUnit.isZero()) continue;
        const clave = `subreceta:${subId}`;
        const previo = agg.porArticulo.get(clave) ?? {
          tipo: "subreceta" as const,
          id: subId,
          cantidad: new Decimal(0),
          costo: new Decimal(0),
        };
        const usado = perUnit.times(cantidad);
        previo.cantidad = previo.cantidad.plus(usado);
        previo.costo = previo.costo.plus(
          usado.times(costoUnitarioDeSubreceta(subId, graph, memoCostos, v.date)),
        );
        agg.porArticulo.set(clave, previo);
      }
    }

    porPlatillo.set(v.recipeId, agg);
  }

  // Los nombres y unidades de los articulos, de una sola vez.
  const productIds = new Set<string>();
  const subIds = new Set<string>();
  for (const agg of porPlatillo.values()) {
    for (const a of agg.porArticulo.values()) {
      if (a.tipo === "producto") productIds.add(a.id);
      else subIds.add(a.id);
    }
  }
  const productos = await prisma.product.findMany({
    where: { id: { in: [...productIds] } },
    select: { id: true, name: true, baseUnit: true },
  });
  const nombreDeProducto = new Map(productos.map((p) => [p.id, p]));

  const platillos: PlatilloVendido[] = [];
  for (const [recipeId, agg] of porPlatillo) {
    const costo = [...agg.porArticulo.values()].reduce(
      (s, a) => s.plus(a.costo),
      new Decimal(0),
    );
    const dinero = agg.dinero.toNumber();
    const ingredientes: IngredienteVendido[] = [...agg.porArticulo.values()]
      .map((a) => {
        const sub = a.tipo === "subreceta" ? graph.recipes.get(a.id) : null;
        const prod = a.tipo === "producto" ? nombreDeProducto.get(a.id) : null;
        return {
          tipo: a.tipo,
          id: a.id,
          nombre: sub?.name ?? prod?.name ?? "(ya no existe)",
          unidad: sub ? String(sub.yieldUnit) : (prod?.baseUnit ?? ""),
          cantidad: a.cantidad.toNumber(),
          costo: a.costo.toNumber(),
        };
      })
      .sort((a, b) => b.costo - a.costo || a.nombre.localeCompare(b.nombre, "es"));

    platillos.push({
      recipeId,
      nombre: agg.nombre,
      categoria: agg.categoria,
      cantidad: agg.cantidad.toNumber(),
      dinero,
      precioPromedio: agg.cantidad.isZero() ? 0 : dinero / agg.cantidad.toNumber(),
      costo: costo.toNumber(),
      margen: dinero - costo.toNumber(),
      costoPct: dinero === 0 ? null : (costo.toNumber() / dinero) * 100,
      sinReceta: agg.sinReceta,
      provisional: fuente.provisional,
      ingredientes,
    });
  }

  // El que mas vendio, arriba.
  platillos.sort((a, b) => b.dinero - a.dinero || a.nombre.localeCompare(b.nombre, "es"));

  const presentes = new Set<string>();
  for (const p of platillos) if (p.categoria) presentes.add(p.categoria);

  return {
    platillos,
    totalDinero: platillos.reduce((s, p) => s + p.dinero, 0),
    totalCosto: platillos.reduce((s, p) => s + p.costo, 0),
    totalPlatillos: platillos.reduce((s, p) => s + p.cantidad, 0),
    categorias: [...presentes].sort((a, b) => a.localeCompare(b, "es")),
    provisional: fuente.provisional,
    bajadoEn: fuente.bajadoEn,
    sinEquivalencia: fuente.sinEquivalencia.sort((a, b) => b.dinero - a.dinero),
  };
}
