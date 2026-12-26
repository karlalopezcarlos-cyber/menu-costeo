/**
 * Lo que ya salio de la cocina hoy, segun lo que lleva vendido el punto de venta.
 *
 * Es deliberadamente un calculo APARTE, no un ingrediente de `computeInventarioAlCorte`. Ese
 * motor alimenta Kardex, Rotacion, Auditoria y el estado de resultados, y ahi el numero
 * provisional no tiene nada que hacer: un dia a medias no se costea ni se audita. Aqui la
 * pregunta es otra --"¿cuanto me queda AHORITA?"-- y para contestarla si sirve.
 *
 * Por eso tampoco se guarda nada. Se lee la descarga provisional del dia y se explota contra
 * las recetas en el momento. Cuando el dia cierre, entrara por el camino normal como venta, y
 * este calculo dejara de aplicarse solo porque el dia ya no sera "hoy".
 */

import { Decimal } from "decimal.js";
import { prisma } from "@/lib/prisma";
import {
  getRecipeUsagePerUnit,
  loadOrgRecipeGraph,
  type RecipeGraph,
} from "@/lib/costing";
import { normalize } from "@/lib/normalize";
import type { FilaDeReporte } from "@/lib/analytics/portal";
import type { ArticuloTipo } from "@/lib/kardex-types";

export interface ConsumoDeHoy {
  /** Clave "producto:<id>" o "subreceta:<id>" -> cuanto se consumio. */
  porArticulo: Map<string, number>;
  /** Cuantos platillos se vendieron en total. */
  platillos: number;
  /** Renglones del reporte que no tienen receta: su consumo NO esta contado. */
  sinReceta: string[];
  /** A que hora se bajo lo que se esta usando. Null si no hay nada de hoy. */
  bajadoEn: Date | null;
}

export function claveDeArticulo(tipo: ArticuloTipo, id: string): string {
  return `${tipo}:${id}`;
}

/**
 * Explota las filas del reporte a consumo por articulo.
 *
 * Separado de la base de datos para poder comprobarlo: es la misma regla de un solo nivel que
 * usa el kardex --lo que la receta lista directo, mas las subrecetas que lista--, y aqui se
 * equivoca uno facil con los renglones que no tienen receta.
 */
export function explotarFilas(
  filas: FilaDeReporte[],
  recetaPorNombre: Map<string, string>,
  graph: RecipeGraph,
  fecha: Date,
  /**
   * Las recetas que cuentan, cuando se esta mirando UN almacen. Sin esto, filtrar Existencias
   * por panaderia le restaria el consumo del dia de TODA la sucursal a la existencia de la
   * panaderia, y la pantalla mostraria un faltante que no existe.
   */
  soloRecetas?: Set<string>,
): Omit<ConsumoDeHoy, "bajadoEn"> {
  const porArticulo = new Map<string, number>();
  const sinReceta: string[] = [];
  let platillos = 0;

  for (const fila of filas) {
    if (fila.unidades === 0) continue;
    const recipeId = recetaPorNombre.get(normalize(fila.descripcion));
    if (!recipeId) {
      sinReceta.push(fila.descripcion);
      continue;
    }
    // Un platillo que se descuenta de otro almacen no es un platillo sin receta: se salta sin
    // anotarse, porque avisar de el aqui seria avisar de un problema que no hay.
    if (soloRecetas && !soloRecetas.has(recipeId)) continue;
    // Una receta rota --un ciclo, una subreceta que se borro-- no debe tumbar la pantalla de
    // existencias: ese renglon se reporta como sin receta y los demas siguen contando.
    let usage;
    try {
      usage = getRecipeUsagePerUnit(recipeId, graph, fecha);
    } catch {
      usage = null;
    }
    if (!usage) {
      sinReceta.push(fila.descripcion);
      continue;
    }
    platillos += fila.unidades;
    const vendidas = new Decimal(fila.unidades);

    for (const [productId, perUnit] of usage.products) {
      if (perUnit.isZero()) continue;
      const clave = claveDeArticulo("producto", productId);
      const previo = porArticulo.get(clave) ?? 0;
      porArticulo.set(clave, previo + perUnit.times(vendidas).toNumber());
    }
    // Vender un platillo que lleva salsa consume la salsa, igual que en el kardex.
    for (const [subId, perUnit] of usage.subRecipes) {
      if (perUnit.isZero()) continue;
      const clave = claveDeArticulo("subreceta", subId);
      const previo = porArticulo.get(clave) ?? 0;
      porArticulo.set(clave, previo + perUnit.times(vendidas).toNumber());
    }
  }

  return { porArticulo, platillos, sinReceta };
}

/** Vacio, para cuando no hay nada provisional de hoy. */
export function sinConsumo(): ConsumoDeHoy {
  return { porArticulo: new Map(), platillos: 0, sinReceta: [], bajadoEn: null };
}

/**
 * Lo consumido hoy en esta sucursal, segun la ultima bajada provisional.
 *
 * Solo cuenta lo que esta SIN cargar: en cuanto el dia se carga como venta, su consumo ya lo
 * tiene el motor de siempre y contarlo aqui tambien lo restaria dos veces.
 */
export async function consumoDeHoy(
  organizationId: string,
  sucursalId: string,
  hoy: string,
  soloRecetas?: Set<string>,
): Promise<ConsumoDeHoy> {
  const fecha = new Date(`${hoy}T00:00:00.000Z`);

  const descarga = await prisma.analyticsDescarga.findUnique({
    where: { sucursalId_fecha: { sucursalId, fecha } },
    select: { filas: true, renglones: true, estado: true, bajadaEn: true },
  });
  if (!descarga || descarga.estado !== "BAJADA" || descarga.renglones === 0) return sinConsumo();

  const filas = descarga.filas as unknown as FilaDeReporte[];
  if (!Array.isArray(filas) || filas.length === 0) return sinConsumo();

  const [alias, graph] = await Promise.all([
    prisma.dishAlias.findMany({
      where: { sucursalId, recipeId: { not: null }, ignored: false },
      select: { normalizedName: true, recipeId: true },
    }),
    loadOrgRecipeGraph(organizationId, sucursalId, { conHistorial: true }),
  ]);

  const recetaPorNombre = new Map(
    alias.filter((a) => a.recipeId).map((a) => [a.normalizedName, a.recipeId as string]),
  );

  return {
    ...explotarFilas(filas, recetaPorNombre, graph, fecha, soloRecetas),
    bajadoEn: descarga.bajadaEn,
  };
}
