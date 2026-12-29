/**
 * Lo que entra a una transformacion, resuelto a un solo nombre y una sola unidad.
 *
 * Desde que una mezcla (subreceta) puede entrar igual que un producto, `PortioningEntry` trae
 * dos origenes posibles y solo uno lleno. Media docena de pantallas lo unico que quieren es
 * "de que fue" y "en que unidad", y si cada una desenreda los dos campos por su cuenta, la que
 * se olvide ensenia "undefined" o truena. Se desenreda aqui, una vez.
 */
import { UNIT_LABELS, type UnitValue } from "@/lib/units";

export type OrigenCrudo = {
  product: { name: string; baseUnit: string } | null;
  subRecipe: { name: string; yieldUnit: string } | null;
};

export type Origen = {
  nombre: string;
  unidad: UnitValue;
  unidadLabel: string;
  esMezcla: boolean;
};

export function origenDe(entry: OrigenCrudo): Origen {
  if (entry.subRecipe) {
    const unidad = entry.subRecipe.yieldUnit as UnitValue;
    return {
      nombre: entry.subRecipe.name,
      unidad,
      unidadLabel: UNIT_LABELS[unidad] ?? entry.subRecipe.yieldUnit,
      esMezcla: true,
    };
  }
  if (entry.product) {
    const unidad = entry.product.baseUnit as UnitValue;
    return {
      nombre: entry.product.name,
      unidad,
      unidadLabel: UNIT_LABELS[unidad] ?? entry.product.baseUnit,
      esMezcla: false,
    };
  }
  // No deberia pasar: la captura exige uno de los dos. Si pasa, se dice en pantalla en vez de
  // romperla, porque una transformacion sin origen sigue teniendo salidas que alguien necesita
  // ver para entender que le movio el inventario.
  return { nombre: "(sin origen)", unidad: "KG", unidadLabel: "", esMezcla: false };
}

/** El `select` de Prisma que `origenDe` necesita. Se escribe una vez y se reutiliza. */
export const SELECT_ORIGEN = {
  product: { select: { name: true, baseUnit: true } },
  subRecipe: { select: { name: true, yieldUnit: true } },
} as const;

/**
 * Lo minimo que la captura necesita saber de lo que entra. Un producto lo cumple y una mezcla
 * tambien, asi que `armarSalidas` funciona igual para los dos sin saber cual le toco.
 */
export type OrigenDeCaptura = {
  id: string;
  name: string;
  baseUnit: UnitValue;
  baseUnitLabel: string;
};

/**
 * Como viaja en el formulario lo que entra: `producto:<id>` o `mezcla:<id>`.
 *
 * Un solo campo para los dos, con el tipo escrito adentro. La alternativa --dos campos y
 * adivinar cual viene lleno-- deja la puerta abierta a que lleguen los dos y el servidor
 * escoja; asi solo puede llegar uno y se lee de un vistazo en el HTML.
 */
export type OrigenElegido =
  | { tipo: "producto"; id: string }
  | { tipo: "mezcla"; id: string };

export function valorDeOrigen(tipo: "producto" | "mezcla", id: string): string {
  return `${tipo}:${id}`;
}

export function leerOrigen(valor: string): OrigenElegido | null {
  const limpio = valor.trim();
  if (limpio.startsWith("mezcla:")) {
    const id = limpio.slice("mezcla:".length);
    return id ? { tipo: "mezcla", id } : null;
  }
  // Sin prefijo es un producto: asi siguen sirviendo las plantillas y los enlaces de antes,
  // que mandaban el id pelon.
  const id = limpio.startsWith("producto:") ? limpio.slice("producto:".length) : limpio;
  return id ? { tipo: "producto", id } : null;
}

/** El valor codificado de lo que entra, para una plantilla o una transformacion guardada. */
export function origenGuardado(fila: {
  sourceProductId?: string | null;
  sourceSubRecipeId?: string | null;
  productId?: string | null;
  subRecipeId?: string | null;
}): string {
  const mezcla = fila.sourceSubRecipeId ?? fila.subRecipeId ?? null;
  if (mezcla) return valorDeOrigen("mezcla", mezcla);
  const producto = fila.sourceProductId ?? fila.productId ?? null;
  return producto ? valorDeOrigen("producto", producto) : "";
}
