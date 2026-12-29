import Decimal from "decimal.js";
import type { OrigenDeCaptura } from "@/lib/transformaciones/origen";
import {
  resolveRefQtyPerUnit,
  TransformationError,
  type TransformationOutputInput,
  type TransformationProduct,
} from "@/lib/transformations";

/** Un renglon de "que salio" tal como viene de la pantalla, sin interpretar. */
export type FilaCapturada = { productId: string; qty: string; ref: string };

/**
 * Convierte los renglones tecleados en las salidas que entiende el calculo.
 *
 * Vive aparte porque la usan el alta y la correccion, y tienen que validar exactamente igual:
 * el dia que una acepte algo que la otra rechaza, la pantalla deja guardar al capturar y
 * revienta al corregir, o peor, al reves.
 *
 * Avienta TransformationError, como el calculo, para que quien la llame atrape los dos males
 * en el mismo lugar.
 */
export function armarSalidas(
  porId: Map<string, TransformationProduct>,
  /**
   * Lo que entro. Se pide por forma y no por tipo porque desde diciembre de 2026 puede ser un
   * producto o una MEZCLA (subreceta), y de los dos aqui solo se usan el nombre, la unidad y el
   * id: para repartir el costo entre las salidas da igual cual de los dos sea.
   */
  source: OrigenDeCaptura,
  capturadas: FilaCapturada[],
): TransformationOutputInput[] {
  if (capturadas.length === 0) {
    throw new TransformationError("Captura al menos un producto que haya salido, con su cantidad.");
  }

  const vistos = new Set<string>();
  const outputs: TransformationOutputInput[] = [];

  for (const fila of capturadas) {
    const output = porId.get(fila.productId);
    if (!output) throw new TransformationError("Uno de los productos que salieron no existe o esta archivado.");
    if (output.id === source.id) {
      throw new TransformationError(`${output.name} no puede entrar y salir en la misma transformacion.`);
    }
    if (vistos.has(output.id)) {
      throw new TransformationError(`${output.name} esta capturado dos veces. Juntalo en un solo renglon.`);
    }
    vistos.add(output.id);

    // La referencia que se teclea en la pantalla manda sobre la de la ficha: el dia que se
    // cortaron porciones de 25 g en vez de 20, se captura 25 y el costo sale bien.
    let refQty: Decimal | null = null;
    if (fila.ref) {
      try {
        const tecleada = new Decimal(fila.ref);
        if (tecleada.gt(0)) refQty = tecleada;
      } catch {
        throw new TransformationError(`El peso por unidad de ${output.name} no es un numero.`);
      }
    }
    refQty ??= resolveRefQtyPerUnit(source.baseUnit, output);
    // Con una sola salida el gramaje da igual: todo lo que entro se va a esa salida se mida
    // como se mida. Solo hace falta cuando hay varias y hay que repartir entre ellas.
    if (!refQty && capturadas.length === 1) refQty = new Decimal(1);
    if (!refQty) {
      throw new TransformationError(`Como de esta tanda salieron varias cosas, necesito cuanto ${source.baseUnitLabel} de ${source.name} lleva cada ${output.name}, para repartir el costo. Capturalo en el renglon.`);
    }

    outputs.push({
      productId: output.id,
      productName: output.name,
      qty: fila.qty,
      refQtyPerUnit: refQty,
      extraCostPerUnit: output.extraCostPerUnit,
    });
  }

  return outputs;
}

/** Los renglones que de verdad traen algo. Lo demas son filas vacias de la pantalla. */
export function filasConDatos(
  productIds: string[],
  qtys: string[],
  refs: string[],
): FilaCapturada[] {
  return productIds
    .map((productId, i) => ({
      productId: productId.trim(),
      qty: (qtys[i] ?? "").trim(),
      ref: (refs[i] ?? "").trim(),
    }))
    .filter((o) => o.productId && o.qty);
}
