/**
 * Tipos del centro de alertas, sin nada de base de datos.
 *
 * Viven aparte para que una tarjeta pueda ser componente de cliente sin arrastrar Prisma al
 * navegador. Mismo corte que hicieron el kardex y rotacion, y por la misma razon.
 */

export type TipoDeAlerta = "comprar" | "no_comprar" | "contar" | "precio" | "margen";

/**
 * Que tan confiable es la alerta, segun hace cuanto se conto lo que la sostiene.
 *
 * No es un adorno: la existencia cuelga del ultimo conteo, asi que una alerta armada sobre un
 * conteo de hace dos meses es una estimacion, no un hecho. Decirlo en la tarjeta es la
 * diferencia entre una herramienta y una adivinanza con tipografia bonita.
 */
export type Confianza = "alta" | "media" | "baja";

export type Alerta = {
  /** Estable entre recargas: tipo + articulo. Sirve de key y, el dia que haya posponer, de id. */
  clave: string;
  tipo: TipoDeAlerta;
  articuloNombre: string;
  /** Lo que se hace al tocarla. */
  href: string;
  accion: string;
  /** El renglon de en medio, ya redactado: "cobertura 2 dias, sugerido 25 kg". */
  detalle: string;
  /** La linea chica de abajo. */
  nota: string | null;
  /**
   * Los pesos de los que habla la alerta. NO se suman entre tipos distintos: lo que hay que
   * gastar, lo que esta detenido y lo que no se ha contado son tres cosas que no se parecen.
   */
  dinero: number;
  confianza: Confianza;
};

export type GrupoDeAlertas = {
  tipo: TipoDeAlerta;
  /** Las que se pintan: las mas caras. */
  alertas: Alerta[];
  /** Cuantas hay en total, aunque no se pinten. */
  total: number;
  /** La suma de TODAS las del grupo, no solo las que se ven. */
  dinero: number;
  /** A donde ir a verlas todas. */
  verTodasHref: string;
};

export type CentroDeAlertas = {
  grupos: GrupoDeAlertas[];
  /** Las tarjetas que se van a pintar; es el numero que lleva la campanita. */
  acciones: number;
  /** De que conteo cuelgan las existencias con las que se calculo todo. */
  baseDelConteo: string;
  /** Hace cuantos dias se conto, o null si esta sucursal no tiene ni un conteo. */
  diasDesdeElConteo: number | null;
  /** El periodo de consumo que se midio, para poder decirlo en pantalla. */
  desde: string;
  /** El de COMPRAR, que es mas corto: se compra por semana, no por mes. */
  desdeCompra: string;
  hasta: string;
};

/** Las claves de las tarjetas que se pintan. */
export function clavesVisibles(centro: CentroDeAlertas): string[] {
  return centro.grupos.flatMap((g) => g.alertas.map((a) => a.clave));
}

export const ETIQUETAS: Record<TipoDeAlerta, { titulo: string; coletilla: string }> = {
  comprar: { titulo: "COMPRAR", coletilla: "Urgente" },
  no_comprar: { titulo: "NO COMPRAR", coletilla: "Dinero detenido" },
  contar: { titulo: "CONTAR", coletilla: "Revisar" },
  precio: { titulo: "PROVEEDOR SUBIO PRECIO", coletilla: "Se encarecio" },
  margen: { titulo: "PLATILLO PERDIO MARGEN", coletilla: "Deja menos" },
};

/**
 * Cuantas tarjetas se pintan de cada tipo.
 *
 * Son pocas a proposito. En produccion hay sucursales con 132 articulos en riesgo de faltante y
 * 188 en sobrestock al mismo tiempo: una pantalla con 320 tarjetas no es un centro de alertas,
 * es la misma tabla de rotacion con otro nombre y nadie la lee. Aqui van las mas caras de cada
 * tipo y el resto se ve en su pantalla, que para eso tiene filtros.
 */
export const POR_GRUPO = 5;

/** Un numero de pesos redactado corto, para los renglones de las tarjetas. */
export function pesos(n: number): string {
  return n.toLocaleString("es-MX", {
    style: "currency",
    currency: "MXN",
    maximumFractionDigits: 0,
  });
}

/** "2 dias" / "1 dia", para no repetir el singular en cinco lugares. */
export function dias(n: number): string {
  const redondeado = Math.round(n);
  return `${redondeado} ${redondeado === 1 ? "dia" : "dias"}`;
}

/**
 * La confianza de una alerta a partir de hace cuanto se conto el articulo.
 *
 * Los cortes son una propuesta, no una verdad: una semana es lo que tarda en desviarse un
 * conteo en una cocina que se mueve, y tres semanas es donde ya conviene volver a contar.
 */
export function confianzaPorDias(diasDesdeElConteo: number | null): Confianza {
  if (diasDesdeElConteo === null) return "baja";
  if (diasDesdeElConteo <= 7) return "alta";
  if (diasDesdeElConteo <= 21) return "media";
  return "baja";
}
