/**
 * De donde sale la mezcla que entra a una transformacion.
 *
 * Karla lo pidio asi: "entra 1 kg de mezcla, salen porciones de hamburguesa, y a la vez
 * descuenta el 1 kg de la mezcla y los ingredientes que la conforman --molida, tocino--; no
 * sera necesario registrar primero la produccion, si se tienen que contemplar los costos
 * actualizados".
 *
 * Las dos cosas de esa frase caben sin contarse doble, y la razon esta en como ya funciona
 * Fondo: una subreceta ES un renglon de inventario, con existencia propia, que se produce
 * (folio PROD), se consume en las ventas y se cuenta en la Auditoria. Entonces:
 *
 *   - lo que ya habia hecho, se usa. Esa mezcla ya desconto sus ingredientes cuando se produjo;
 *     volver a descontarlos seria cobrarle dos veces la molida.
 *   - lo que falte, se produce en ese momento, y ESA produccion es la que descuenta molida y
 *     tocino, a los costos de hoy.
 *
 * Karla eligio este reparto sobre las dos alternativas mas simples, sabiendo lo que cuesta: el
 * costo del kilo que entra puede venir mezclado (parte al costo de cuando se produjo, parte al
 * de hoy) y hay que correr el motor de existencias al guardar. Lo eligio porque es el unico que
 * nunca descuenta de mas, y tenia razon: con "siempre producir al vuelo", registrar la
 * produccion a mano un dia y transformar al otro le habria descontado la molida dos veces y
 * dejado mezcla fantasma en la Auditoria.
 *
 * Las subrecetas anidadas no son un caso aparte: `PREPARADO GRINGA` lleva `PREPARADO PETROLEO`,
 * que lleva `JUGO DE LIMON`. El grafo de costeo ya las resuelve en profundidad y ya convierte
 * rendimientos (4 kg de limon rinden 1.72 L de jugo), asi que aqui no se recorre nada a mano.
 */
import Decimal from "decimal.js";
import type { Cliente } from "@/lib/gente/sucursal";
import { computeInventarioAlCorte } from "@/lib/kardex";
import { loadOrgRecipeGraph, resolveRecipeCost, type RecipeGraph } from "@/lib/costing";
import type { AlmacenesVisibles } from "@/lib/almacenes/permiso";

export type PlanDeMezcla = {
  /** Cuanto sale de la mezcla que ya estaba hecha. */
  deLaExistencia: Decimal;
  /** Cuanto hay que producir en este momento porque no alcanzaba. */
  aProducir: Decimal;
  /** Costo por unidad de lo que ya estaba hecho, como lo valua el inventario. */
  costoDeLaExistencia: Decimal;
  /** Costo por unidad de producirla hoy, con los precios de hoy. */
  costoDeHoy: Decimal;
  /** El costo por unidad que se congela en la transformacion: el promedio ponderado de los dos. */
  costoPonderado: Decimal;
  /** Si no se pudo costear la receta (le falta precio a un ingrediente). */
  costoIncompleto: boolean;
};

/**
 * Lo que cuesta hoy una unidad de la subreceta, con los precios de hoy.
 *
 * Devuelve null cuando la receta no rinde nada: dividir entre cero daria un costo infinito y
 * un infinito en un costo unitario se propaga a todas las porciones sin que nadie lo note.
 */
export function costoActualPorUnidad(subRecipeId: string, graph: RecipeGraph): Decimal | null {
  const receta = graph.recipes.get(subRecipeId);
  if (!receta || receta.yieldQty.isZero()) return null;
  try {
    const costo = resolveRecipeCost(subRecipeId, graph, new Map(), null, new Set(), 0);
    return costo.total.dividedBy(receta.yieldQty);
  } catch {
    return null;
  }
}

/**
 * Reparte la cantidad que entra entre lo que ya habia y lo que hay que producir.
 *
 * `existencia` y `costoDeLaExistencia` salen del motor de existencias; se reciben ya resueltos
 * para que esta parte --la que decide y reparte-- se pueda probar sin base de datos.
 */
export function repartirMezcla(
  cantidad: Decimal,
  existencia: Decimal,
  costoDeLaExistencia: Decimal,
  costoDeHoy: Decimal | null,
): PlanDeMezcla {
  // Una existencia negativa es inventario que ya estaba en numeros rojos; tomar de ahi seria
  // hundirlo mas y cobrar un costo que no existe. Se trata como cero: todo se produce.
  const hay = existencia.greaterThan(0) ? existencia : new Decimal(0);
  const deLaExistencia = Decimal.min(hay, cantidad);
  const aProducir = cantidad.minus(deLaExistencia);

  const costoIncompleto = costoDeHoy === null;
  // Sin costo de receta, lo producido se valua como lo que ya habia: es lo menos malo, porque
  // el cero haria que la porcion saliera regalada y eso se arrastra al Estado de Resultados.
  const hoy = costoDeHoy ?? costoDeLaExistencia;

  const costoPonderado = cantidad.isZero()
    ? new Decimal(0)
    : deLaExistencia
        .times(costoDeLaExistencia)
        .plus(aProducir.times(hoy))
        .dividedBy(cantidad);

  return {
    deLaExistencia,
    aProducir,
    costoDeLaExistencia,
    costoDeHoy: hoy,
    costoPonderado,
    costoIncompleto,
  };
}

/**
 * El plan completo, leyendo la existencia de la base.
 *
 * La existencia se pregunta AL DIA de la transformacion, no a hoy: registrar el 20 una
 * transformacion del 15 tiene que mirar la mezcla que habia el 15. Y se pregunta al almacen
 * donde se transforma, porque la mezcla de la cocina no es la de la barra.
 */
export async function planDeMezcla(
  cliente: Cliente,
  datos: {
    organizationId: string;
    sucursalId: string;
    subRecipeId: string;
    cantidad: Decimal;
    /** La fecha de la transformacion, en YYYY-MM-DD. */
    fecha: string;
    warehouseId: string | null;
    visibles?: AlmacenesVisibles;
  },
  /** El grafo ya cargado, si quien llama lo tiene. Cargarlo cuesta y casi siempre ya esta. */
  grafo?: RecipeGraph,
): Promise<PlanDeMezcla> {
  const [inventario, graph] = await Promise.all([
    computeInventarioAlCorte(
      datos.organizationId,
      datos.sucursalId,
      datos.fecha,
      { warehouseId: datos.warehouseId, visibles: datos.visibles },
      cliente,
    ),
    grafo
      ? Promise.resolve(grafo)
      : loadOrgRecipeGraph(datos.organizationId, datos.sucursalId, undefined, cliente),
  ]);

  const renglon = inventario.rows.find(
    (r) => r.articuloTipo === "subreceta" && r.articuloId === datos.subRecipeId,
  );

  return repartirMezcla(
    datos.cantidad,
    new Decimal(renglon?.saldo ?? 0),
    new Decimal(renglon?.unitCost ?? 0),
    costoActualPorUnidad(datos.subRecipeId, graph),
  );
}
