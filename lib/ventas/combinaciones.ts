/**
 * Analizador de costos por combinacion.
 *
 * El punto de venta manda los modificadores como renglones propios, y el nombre trae todo lo
 * que hace falta para armar el plato:
 *
 *     R. 6 PZA BBQ B.65 GRS   ->  6 piezas de boneless, salsa BBQ, 65 gramos de salsa
 *     R. 8 PZA THUNDER A.70 GRS -> 8 piezas de alita, salsa Thunder, 70 gramos
 *
 * De ahi sale la pregunta que esto contesta: el parmesano cuesta veinte veces lo que el lemon
 * pepper, y hasta ahora no habia donde verlo porque los dos se venden en $0 dentro de una
 * promocion.
 *
 * El costo de una combinacion son dos pedazos que viven en recetas distintas:
 *
 *   - la PROTEINA: N piezas de boneless o de alita, que es la receta "N BONELESS" / "N ALITAS";
 *   - la SALSA: la receta del modificador, que trae el gramaje exacto.
 *
 * No se reimplementa el costeo: sale del mismo grafo de recetas que usa el kardex, con la
 * receta vigente el dia de la venta.
 *
 * Lo que esto NO puede decir, y conviene tenerlo claro: cual salsa fue con cual ticket. El
 * reporte del punto de venta es de popularidad, no de tickets. Para costos no estorba --que
 * "R. 6 PZA BBQ B.65 GRS" salga 7 veces ya dice que siete veces alguien pidio 6 boneless con
 * BBQ-- pero impide saber que mas llevaba esa cuenta.
 */

import { Decimal } from "decimal.js";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { loadOrgRecipeGraph, resolveRecipeCost, type RecipeGraph } from "@/lib/costing";

/**
 * El cliente de base que se usa. Se recibe desde afuera para poder probar esto dentro de una
 * transaccion que se revienta al final: con el `prisma` global, una prueba no ve lo que acaba
 * de escribir y da un falso negativo.
 */
export type Cliente = Prisma.TransactionClient | typeof prisma;

/** Lo que se le pone encima: alita o boneless. Es la letra antes del gramaje. */
export type Proteina = "ALITA" | "BONELESS";

export interface ModificadorLeido {
  piezas: number;
  sabor: string;
  proteina: Proteina;
  gramos: number;
}

/**
 * Lee "R. 6 PZA BBQ B.65 GRS" y saca sus pedazos. Devuelve null para todo lo que no sea una
 * combinacion de piezas con salsa: la catsup, las papas, la bolsa, el refresco de cortesia.
 * Esos no se tiran, se muestran aparte como extras.
 *
 * La letra es la parte delicada: "A." es alita y "B." es boneless, y van pegadas al gramaje
 * sin espacio. Un sabor puede traer varias palabras ("MANGO HABANERO", "QUESO JALAPENO"), asi
 * que se toma todo lo que haya entre las piezas y la letra.
 */
export function leerModificador(nombre: string): ModificadorLeido | null {
  const m = /^R\.\s*(\d+)\s*PZA\s+(.+?)\s+([AB])\.\s*([\d.]+)\s*GRS?\s*$/i.exec(nombre.trim());
  if (!m) return null;
  const piezas = Number(m[1]);
  const gramos = Number(m[4]);
  if (!Number.isFinite(piezas) || piezas <= 0) return null;
  if (!Number.isFinite(gramos) || gramos < 0) return null;
  return {
    piezas,
    sabor: m[2].trim().toUpperCase(),
    proteina: m[3].toUpperCase() === "A" ? "ALITA" : "BONELESS",
    gramos,
  };
}

export interface Combinacion {
  /** "8 alitas BBQ" */
  etiqueta: string;
  piezas: number;
  sabor: string;
  proteina: Proteina;
  gramos: number;
  /** Cuantas veces salio en el periodo. */
  cantidad: number;
  /** Lo que cuesta la proteina de una combinacion: N piezas. */
  costoProteina: number;
  /** Lo que cuesta la salsa de una combinacion. */
  costoSalsa: number;
  /** Los dos juntos. */
  costoUnitario: number;
  /** Lo que costo en todo el periodo. */
  costoTotal: number;
  /** Gramos de salsa por pieza: con esto se ve quien se pasa de la mano. */
  gramosPorPieza: number;
  /**
   * Lo que se cobra por la combinacion.
   *
   * Sale del PLATO, no de la salsa: en un lugar de alitas el cliente paga "8 alitas" y escoge
   * el sabor sin costo, asi que el precio vive en la receta "8 ALITAS" y no en las veinte
   * recetas de salsa. Si la salsa ademas se cobra aparte, se le suma.
   */
  precio: number | null;
  /**
   * El precio no era de esa presentacion exacta sino sacado por regla de tres de las que si
   * tienen precio. Se marca para que en pantalla se vea que es aproximado.
   */
  precioAproximado: boolean;
  /** Precio menos costo. */
  utilidad: number | null;
  /** La utilidad como porcentaje del precio, que es como se lee en un menu. */
  utilidadPct: number | null;
  costoPct: number | null;
  /** Que no se pudo costear, para decirlo en vez de enseniar un cero. */
  sinCosteoDeProteina: boolean;
}

/** Lo que no es una combinacion: catsup, papas, empaque, cortesias. */
export interface Extra {
  nombre: string;
  cantidad: number;
  costoUnitario: number;
  costoTotal: number;
}

export interface AnalisisDeCombinaciones {
  combinaciones: Combinacion[];
  extras: Extra[];
  /** Cuanto costaron los modificadores en todo el periodo. */
  costoDeCombinaciones: number;
  costoDeExtras: number;
  /** Nombres que parecian combinacion y no se pudieron costear, para poder arreglarlos. */
  sinCostear: string[];
}

/** Cuanto cuesta una pieza de cada proteina, sacado de las recetas "N BONELESS" / "N ALITAS". */
export type CostoPorPieza = Map<Proteina, Decimal>;

/**
 * El costo de una pieza, promediando las presentaciones que existan.
 *
 * Se promedia en lugar de tomar una sola porque las presentaciones no siempre dan exactamente
 * el mismo numero -una puede traer un poco mas de harina- y porque asi una receta rara no
 * desvia todo el analisis.
 */
export function costoPorPieza(
  presentaciones: { piezas: number; costo: Decimal }[],
): Decimal | null {
  const buenas = presentaciones.filter((p) => p.piezas > 0 && p.costo.gt(0));
  if (buenas.length === 0) return null;
  const suma = buenas.reduce((t, p) => t.plus(p.costo.dividedBy(p.piezas)), new Decimal(0));
  return suma.dividedBy(buenas.length);
}

/** Como se llama una combinacion en pantalla. */
export function etiquetaDe(m: ModificadorLeido): string {
  const cosa = m.proteina === "ALITA" ? "alitas" : "boneless";
  return `${m.piezas} ${cosa} ${m.sabor}`;
}

type VentaCruda = { recipeId: string; nombre: string; cantidad: Decimal };

/**
 * Las ventas del periodo, por receta. Sale de DailySale y no de la descarga de Analytics para
 * que sirva igual con las ventas que se suben a mano.
 */
async function ventasPorReceta(
  db: Cliente,
  sucursalId: string,
  desde: Date,
  hasta: Date,
): Promise<VentaCruda[]> {
  const ventas = await db.dailySale.findMany({
    where: { sucursalId, date: { gte: desde, lte: hasta } },
    select: { recipeId: true, quantitySold: true, recipe: { select: { name: true } } },
  });
  const porReceta = new Map<string, VentaCruda>();
  for (const v of ventas) {
    const ya = porReceta.get(v.recipeId);
    const cantidad = new Decimal(v.quantitySold.toString());
    if (ya) ya.cantidad = ya.cantidad.plus(cantidad);
    else porReceta.set(v.recipeId, { recipeId: v.recipeId, nombre: v.recipe.name, cantidad });
  }
  return [...porReceta.values()];
}

/** El costo de una receta ese dia, o null si no se pudo. */
function costoDe(recipeId: string, graph: RecipeGraph, fecha: Date): Decimal | null {
  try {
    return resolveRecipeCost(recipeId, graph, new Map(), fecha).total;
  } catch {
    return null;
  }
}

export async function computeCombinaciones(
  organizationId: string,
  sucursalId: string,
  desde: Date,
  hasta: Date,
  db: Cliente = prisma,
  /**
   * Incluir las combinaciones del catalogo que no se vendieron, en cero.
   *
   * No es relleno: un sabor caro que nadie pide es justo lo que conviene ver, y con solo lo
   * vendido nunca aparece. Son 130 en Jardines contra las 29 que salieron un jueves.
   */
  incluirNoVendidas = false,
): Promise<AnalisisDeCombinaciones> {
  const [ventas, graph] = await Promise.all([
    ventasPorReceta(db, sucursalId, desde, hasta),
    loadOrgRecipeGraph(organizationId, sucursalId, { conHistorial: true }),
  ]);

  // El costo se saca con la receta vigente al cierre del periodo. Dentro de un periodo las
  // recetas casi no se mueven, y partir cada combinacion por dia haria la pantalla ilegible.
  const fecha = hasta;

  // 1. Cuanto cuesta una pieza de cada proteina. Sale de las recetas "N BONELESS" / "N ALITAS"
  //    que existan en el catalogo, no solo de las que se vendieron en el periodo: si ese mes
  //    nadie pidio boneless a la carta, el costo por pieza seguiria haciendo falta.
  const presentaciones = await db.recipe.findMany({
    where: {
      organizationId,
      OR: [{ name: { contains: "BONELESS" } }, { name: { contains: "ALITAS" } }],
    },
    select: { id: true, name: true, sellingPrice: true },
  });
  // El precio del plato por presentacion: "8 ALITAS" -> $150. De aqui sale la utilidad.
  const precioDePlato = new Map<string, Decimal>();
  const ventaPorPieza = new Map<Proteina, { piezas: number; precio: Decimal }[]>([
    ["ALITA", []],
    ["BONELESS", []],
  ]);
  const porProteina = new Map<Proteina, { piezas: number; costo: Decimal }[]>([
    ["ALITA", []],
    ["BONELESS", []],
  ]);
  for (const r of presentaciones) {
    const m = /^(\d+)\s+(BONELESS|ALITAS)$/i.exec(r.name.trim());
    if (!m) continue;
    const costo = costoDe(r.id, graph, fecha);
    if (!costo) continue;
    const proteina: Proteina = m[2].toUpperCase() === "ALITAS" ? "ALITA" : "BONELESS";
    const piezas = Number(m[1]);
    porProteina.get(proteina)!.push({ piezas, costo });
    const venta = r.sellingPrice ? new Decimal(r.sellingPrice.toString()) : null;
    if (venta && venta.gt(0)) {
      precioDePlato.set(`${proteina}:${piezas}`, venta);
      ventaPorPieza.get(proteina)!.push({ piezas, precio: venta });
    }
  }
  // Para una presentacion sin precio propio, el promedio por pieza de las que si lo tienen.
  const precioPorPiezaVenta = new Map<Proteina, Decimal>();
  for (const [p, lista] of ventaPorPieza) {
    const c = costoPorPieza(lista.map((x) => ({ piezas: x.piezas, costo: x.precio })));
    if (c) precioPorPiezaVenta.set(p, c);
  }
  const precioPieza: CostoPorPieza = new Map();
  for (const [p, lista] of porProteina) {
    const c = costoPorPieza(lista);
    if (c) precioPieza.set(p, c);
  }

  // 2. El precio de menu de cada receta, para el margen cuando lo haya.
  const precios = await db.recipe.findMany({
    where: { id: { in: ventas.map((v) => v.recipeId) } },
    select: { id: true, sellingPrice: true },
  });
  const precioPorReceta = new Map(
    precios.map((p) => [p.id, p.sellingPrice ? new Decimal(p.sellingPrice.toString()) : null]),
  );

  // 3. Cada renglon de venta: o es una combinacion, o es un extra, o no es modificador.
  const combinaciones: Combinacion[] = [];
  const extras: Extra[] = [];
  const sinCostear: string[] = [];

  for (const v of ventas) {
    if (!v.nombre.toUpperCase().startsWith("R. ")) continue;
    const costoSalsa = costoDe(v.recipeId, graph, fecha) ?? new Decimal(0);
    const leido = leerModificador(v.nombre);

    if (!leido) {
      extras.push({
        nombre: v.nombre,
        cantidad: v.cantidad.toNumber(),
        costoUnitario: costoSalsa.toNumber(),
        costoTotal: costoSalsa.times(v.cantidad).toNumber(),
      });
      continue;
    }

    const porPieza = precioPieza.get(leido.proteina);
    const costoProteina = porPieza ? porPieza.times(leido.piezas) : new Decimal(0);
    if (!porPieza) sinCostear.push(v.nombre);

    const unitario = costoProteina.plus(costoSalsa);
    // El precio del plato de esas piezas; si no hay uno para esa presentacion exacta, se saca
    // por regla de tres de las que si tienen, y se marca como aproximado.
    const exacto = precioDePlato.get(`${leido.proteina}:${leido.piezas}`) ?? null;
    const porPiezaVenta = precioPorPiezaVenta.get(leido.proteina) ?? null;
    const base = exacto ?? (porPiezaVenta ? porPiezaVenta.times(leido.piezas) : null);
    // La salsa casi siempre va incluida, pero si alguien le puso precio es que se cobra aparte.
    const extraDeSalsa = precioPorReceta.get(v.recipeId) ?? null;
    const precioReal = base
      ? base.plus(extraDeSalsa && extraDeSalsa.gt(0) ? extraDeSalsa : 0)
      : null;

    combinaciones.push({
      etiqueta: etiquetaDe(leido),
      piezas: leido.piezas,
      sabor: leido.sabor,
      proteina: leido.proteina,
      gramos: leido.gramos,
      cantidad: v.cantidad.toNumber(),
      costoProteina: costoProteina.toNumber(),
      costoSalsa: costoSalsa.toNumber(),
      costoUnitario: unitario.toNumber(),
      costoTotal: unitario.times(v.cantidad).toNumber(),
      gramosPorPieza: leido.piezas > 0 ? leido.gramos / leido.piezas : 0,
      precio: precioReal ? precioReal.toNumber() : null,
      precioAproximado: precioReal !== null && exacto === null,
      utilidad: precioReal ? precioReal.minus(unitario).toNumber() : null,
      utilidadPct: precioReal
        ? precioReal.minus(unitario).dividedBy(precioReal).times(100).toNumber()
        : null,
      costoPct: precioReal ? unitario.dividedBy(precioReal).times(100).toNumber() : null,
      sinCosteoDeProteina: !porPieza,
    });
  }

  // Las del catalogo que no salieron en el periodo, en cero. Van despues de armar las
  // vendidas para poder saltarse las que ya estan.
  if (incluirNoVendidas) {
    const yaEstan = new Set(combinaciones.map((c) => c.etiqueta));
    const delCatalogo = await db.recipe.findMany({
      where: { organizationId, name: { startsWith: "R. " } },
      select: { id: true, name: true, sellingPrice: true },
    });
    for (const r of delCatalogo) {
      const leido = leerModificador(r.name);
      if (!leido) continue;
      const etiqueta = etiquetaDe(leido);
      if (yaEstan.has(etiqueta)) continue;
      yaEstan.add(etiqueta);

      const costoSalsa = costoDe(r.id, graph, fecha) ?? new Decimal(0);
      const porPieza = precioPieza.get(leido.proteina);
      const costoProteina = porPieza ? porPieza.times(leido.piezas) : new Decimal(0);
      const unitario = costoProteina.plus(costoSalsa);

      const exacto = precioDePlato.get(`${leido.proteina}:${leido.piezas}`) ?? null;
      const porPiezaVenta = precioPorPiezaVenta.get(leido.proteina) ?? null;
      const base = exacto ?? (porPiezaVenta ? porPiezaVenta.times(leido.piezas) : null);
      const extraDeSalsa = r.sellingPrice ? new Decimal(r.sellingPrice.toString()) : null;
      const precioReal = base
        ? base.plus(extraDeSalsa && extraDeSalsa.gt(0) ? extraDeSalsa : 0)
        : null;

      combinaciones.push({
        etiqueta,
        piezas: leido.piezas,
        sabor: leido.sabor,
        proteina: leido.proteina,
        gramos: leido.gramos,
        cantidad: 0,
        costoProteina: costoProteina.toNumber(),
        costoSalsa: costoSalsa.toNumber(),
        costoUnitario: unitario.toNumber(),
        costoTotal: 0,
        gramosPorPieza: leido.piezas > 0 ? leido.gramos / leido.piezas : 0,
        precio: precioReal ? precioReal.toNumber() : null,
        precioAproximado: precioReal !== null && exacto === null,
        utilidad: precioReal ? precioReal.minus(unitario).toNumber() : null,
        utilidadPct: precioReal
          ? precioReal.minus(unitario).dividedBy(precioReal).times(100).toNumber()
          : null,
        costoPct: precioReal ? unitario.dividedBy(precioReal).times(100).toNumber() : null,
        sinCosteoDeProteina: !porPieza,
      });
    }
  }

  combinaciones.sort((a, b) => b.costoTotal - a.costoTotal);
  extras.sort((a, b) => b.costoTotal - a.costoTotal);

  return {
    combinaciones,
    extras,
    costoDeCombinaciones: combinaciones.reduce((t, c) => t + c.costoTotal, 0),
    costoDeExtras: extras.reduce((t, e) => t + e.costoTotal, 0),
    sinCostear: [...new Set(sinCostear)],
  };
}
