import Decimal from "decimal.js";
import { prisma } from "@/lib/prisma";
import { getRecipeCost, loadOrgRecipeGraph } from "@/lib/costing";
import { pesos, type Alerta } from "./tipos";

/**
 * "El platillo perdio margen": lo que cuesta hacerlo subio mas rapido que lo que se cobra.
 *
 * Se comparan dos meses de ventas reales, cada uno costeado con los precios de SU momento.
 * Esto ultimo es lo que hace honesta la comparacion y es posible gracias al anclaje de
 * precios que ya existia para el costo teorico del Estado de Resultados (costosHasta en
 * loadOrgRecipeGraph): costear el mes pasado con los precios de hoy diria que el platillo
 * siempre costo lo que cuesta ahora, y entonces no habria nada que avisar.
 *
 * Se compara el COSTO EN POR CIENTO del precio, no el costo en pesos, porque es lo que
 * responde la pregunta del negocio. Si el ingrediente subio y el menu subio parejo, el
 * platillo no perdio margen y aqui no sale: eso ya se resolvio.
 *
 * Solo entran platillos cuyo costo esta completo en los dos momentos. Un costeo al que le
 * falta un ingrediente da un numero que parece costo, y comparar dos numeros a medias produce
 * una alarma inventada. Tambien quedan fuera los de costo capturado a mano, que por
 * definicion no se mueven con las compras.
 *
 * Los dos costeos usan la receta de HOY (no se pide conHistorial): asi lo unico que puede
 * mover el numero son los precios de compra. Si alguien le agrega un ingrediente a la receta,
 * eso no se cuenta como que el platillo perdio margen, que es otra conversacion.
 */

export const CORTES_MARGEN = {
  /** Puntos porcentuales de costo. Menos que esto se mueve solo con el tipo de cambio. */
  puntosMinimos: 3,
  /** Un platillo que salio tres veces no sostiene una conclusion. */
  piezasMinimas: 10,
  /** Y la perdida del mes tiene que ser dinero que se note. */
  impactoMinimo: 150,
  /** El tamano de cada ventana: un mes contra el mes anterior. */
  diasPorVentana: 30,
  /**
   * Arriba de esto el costo ya no es un costo. Un platillo que "cuesta" 1108% de su precio no
   * perdio margen: alguien capturo una caja como pieza y el costeo de todo lo que usa ese
   * insumo quedo envenenado. Se ve en produccion: el TE 500 ML de TERRANOVA, por una compra
   * de te capturada a $490 la pieza. Esa tarjeta la da la alerta de precio, que apunta a la
   * causa; esta diria "perdio margen" y mandaria a cambiar la receta, que es el arreglo
   * equivocado.
   */
  costoImposibleArriba: 200,
};

type VentaAgregada = { piezas: Decimal; precioPromedio: Decimal; nombre: string };

async function ventasAgregadas(
  sucursalId: string,
  desde: Date,
  hasta: Date,
): Promise<Map<string, VentaAgregada>> {
  const ventas = await prisma.dailySale.findMany({
    where: { sucursalId, date: { gte: desde, lte: hasta } },
    select: {
      recipeId: true,
      quantitySold: true,
      unitPrice: true,
      recipe: { select: { name: true } },
    },
  });

  const porReceta = new Map<string, { piezas: Decimal; suma: Decimal; nombre: string }>();
  for (const v of ventas) {
    const piezas = new Decimal(v.quantitySold);
    const previo = porReceta.get(v.recipeId);
    if (previo) {
      previo.piezas = previo.piezas.plus(piezas);
      previo.suma = previo.suma.plus(piezas.times(v.unitPrice));
    } else {
      porReceta.set(v.recipeId, {
        piezas,
        suma: piezas.times(v.unitPrice),
        nombre: v.recipe.name,
      });
    }
  }

  const resultado = new Map<string, VentaAgregada>();
  for (const [recipeId, a] of porReceta) {
    if (a.piezas.lte(0)) continue;
    // Precio promedio ponderado por cantidad: un platillo con promocion dos dias no cuenta
    // igual que el precio de lista.
    resultado.set(recipeId, {
      piezas: a.piezas,
      precioPromedio: a.suma.dividedBy(a.piezas),
      nombre: a.nombre,
    });
  }
  return resultado;
}

export async function alertasDeMargen(
  organizationId: string,
  sucursalId: string,
  hasta: string,
): Promise<Alerta[]> {
  const finReciente = new Date(Date.parse(`${hasta}T00:00:00.000Z`));
  const dia = 86_400_000;
  const iniReciente = new Date(finReciente.getTime() - (CORTES_MARGEN.diasPorVentana - 1) * dia);
  const finAnterior = new Date(iniReciente.getTime() - dia);
  const iniAnterior = new Date(finAnterior.getTime() - (CORTES_MARGEN.diasPorVentana - 1) * dia);

  const [ahora, antes, grafoHoy, grafoAntes] = await Promise.all([
    ventasAgregadas(sucursalId, iniReciente, finReciente),
    ventasAgregadas(sucursalId, iniAnterior, finAnterior),
    loadOrgRecipeGraph(organizationId, sucursalId),
    // Los precios de compra vigentes al cerrar el mes anterior, no los de hoy.
    loadOrgRecipeGraph(organizationId, sucursalId, { costosHasta: finAnterior }),
  ]);

  const memoHoy = new Map<string, Decimal>();
  const memoAntes = new Map<string, Decimal>();
  const alertas: Alerta[] = [];

  for (const [recipeId, hoy] of ahora) {
    const ayer = antes.get(recipeId);
    if (!ayer) continue;
    if (hoy.piezas.lt(CORTES_MARGEN.piezasMinimas)) continue;
    if (hoy.precioPromedio.lte(0) || ayer.precioPromedio.lte(0)) continue;

    let costoHoy: Decimal;
    let costoAntes: Decimal;
    try {
      costoHoy = getRecipeCost(recipeId, grafoHoy, memoHoy);
      costoAntes = getRecipeCost(recipeId, grafoAntes, memoAntes);
    } catch {
      // Una receta que se referencia a si misma ya tiene quien la reporte: Recetas y
      // Ingenieria de menu. Aqui se salta y ya.
      continue;
    }
    if (costoHoy.lte(0) || costoAntes.lte(0)) continue;

    // Costo completo en los DOS momentos o no hay comparacion que hacer. Se pregunta DESPUES
    // de costear porque costOrigins se llena al resolver: antes de la primera llamada el mapa
    // esta vacio y preguntarle no sirve de nada.
    if (grafoHoy.costOrigins.get(recipeId) !== "calculado") continue;
    if (grafoAntes.costOrigins.get(recipeId) !== "calculado") continue;

    const pctHoy = costoHoy.dividedBy(hoy.precioPromedio).times(100);
    const pctAntes = costoAntes.dividedBy(ayer.precioPromedio).times(100);
    const puntos = pctHoy.minus(pctAntes);
    if (puntos.lt(CORTES_MARGEN.puntosMinimos)) continue;
    if (pctHoy.greaterThan(CORTES_MARGEN.costoImposibleArriba)) continue;

    // El dinero es el margen que se dejo de ganar sobre lo que SI se vendio este mes. Sirve
    // igual cuando la causa fue el costo que cuando fue bajarle al precio.
    const perdido = puntos.dividedBy(100).times(hoy.precioPromedio).times(hoy.piezas);
    if (perdido.lt(CORTES_MARGEN.impactoMinimo)) continue;

    const subioElCosto = costoHoy.greaterThan(costoAntes);
    const bajoElPrecio = hoy.precioPromedio.lessThan(ayer.precioPromedio);
    const causa = subioElCosto
      ? bajoElPrecio
        ? "subio el costo y bajo el precio promedio"
        : `el costo paso de ${pesos(costoAntes.toNumber())} a ${pesos(costoHoy.toNumber())}`
      : "el costo no se movio: bajo el precio promedio de venta";

    // Vender abajo del costo es otra conversacion que "perdio margen", y conviene decirla.
    const bajoCosto = pctHoy.greaterThan(100) ? " · se vende abajo de lo que cuesta" : "";

    alertas.push({
      clave: `margen:receta:${recipeId}`,
      tipo: "margen",
      articuloNombre: hoy.nombre,
      href: `/recipes/${recipeId}`,
      accion: "Ver receta",
      detalle: `costo ${pctAntes.toFixed(0)}% → ${pctHoy.toFixed(0)}% del precio`,
      nota:
        `${pesos(perdido.toNumber())} menos de margen en ${hoy.piezas.toNumber().toLocaleString("es-MX")} ` +
        `piezas · ${causa}${bajoCosto}`,
      dinero: perdido.toNumber(),
      // No cuelga de ningun conteo: son ventas capturadas y compras capturadas.
      confianza: "alta",
    });
  }

  return alertas;
}
