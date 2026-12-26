import { prisma } from "@/lib/prisma";
import { computeRotacionYCobertura, type RenglonDeRotacion } from "@/lib/rotacion";
import { alertasDeMargen } from "./margenes";
import { alertasDePrecio } from "./precios";
import {
  confianzaPorDias,
  dias as diasTexto,
  pesos,
  POR_GRUPO,
  type Alerta,
  type CentroDeAlertas,
  type GrupoDeAlertas,
} from "./tipos";

/**
 * El centro de alertas: que hay que hacer hoy, ordenado por dinero.
 *
 * No inventa numeros. Las tres de inventario salen enteras de Rotacion y cobertura --el mismo
 * calculo que ya se ve en esa pantalla, leido de otra manera--, la de precio compara dos
 * compras capturadas (ver precios.ts) y la de margen compara dos meses de ventas reales, cada
 * uno costeado con los precios de su momento (ver margenes.ts). Que no haya una segunda verdad
 * es el punto: si la alerta dijera una cobertura y la tabla otra, dejarian de creerle a las dos.
 *
 * Lo unico que esta pantalla agrega es el recorte: de cada tipo se pintan las mas caras y el
 * resto se manda a su pantalla. En produccion hay sucursales con 320 articulos fuera de rango
 * al mismo tiempo; pintarlos todos seria devolver el problema entero sin ayudar a empezar.
 */

/** Los ultimos 30 dias: el periodo de Rotacion, y con el que se miden sobrestock y conteos. */
const DIAS_DE_CONSUMO = 30;

/**
 * Lo que hay que COMPRAR se mide con la ultima SEMANA, no con el mes.
 *
 * Se compra cada semana, asi que la pregunta real es si lo que hay aguanta hasta el proximo
 * pedido, y para eso el consumo del mes pasado promedia de mas: una temporada floja de hace
 * tres semanas rebaja el ritmo de hoy y la sugerencia sale corta.
 *
 * El precio de la ventana corta es que es mas nerviosa. Un fin de semana fuerte sube el
 * consumo diario y pide comprar de mas; una semana muerta lo baja y pide comprar de menos. Y
 * lo que se vende cada diez dias puede salir con consumo cero en siete, y entonces no aparece
 * aqui aunque se este acabando. Las otras tres alertas se quedan en 30 dias justamente para
 * que lo lento no se pierda: lo que no salga por comprar sale por contar.
 */
export const DIAS_PARA_COMPRAR = 7;

/**
 * Los cortes son una PROPUESTA, no una verdad del negocio. Se dejan juntos y con nombre para
 * que cambiarlos sea una linea y no una caceria.
 */
export const CORTES = {
  /** Debajo de esto, el dinero detenido no vale una tarjeta en la pantalla principal. */
  dineroDetenidoMinimo: 200,
  /** Un articulo sin contar en tres semanas ya conviene volverlo a contar. */
  diasSinContar: 21,
  /** Y solo si lo que hay guardado vale la pena ir a pesarlo. */
  valorSinContarMinimo: 500,
};

function haceDias(n: number): string {
  const hoy = new Date();
  return new Date(Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth(), hoy.getUTCDate() - n + 1))
    .toISOString()
    .slice(0, 10);
}

function hoyUTC(): string {
  return new Date().toISOString().slice(0, 10);
}

function diasEntre(fecha: Date, hasta: string): number {
  const a = Date.parse(`${hasta}T00:00:00.000Z`);
  return Math.max(0, Math.round((a - fecha.getTime()) / 86_400_000));
}

const clave = (tipo: string, id: string) => `${tipo}:${id}`;

/** Una cantidad con su unidad, sin decimales de mas: "25 kg", "1,200 pza". */
function cantidad(n: number, unitLabel: string): string {
  const redondeado = n >= 10 ? Math.round(n) : Math.round(n * 100) / 100;
  return `${redondeado.toLocaleString("es-MX")} ${unitLabel.toLowerCase()}`;
}

/**
 * Hace cuanto se conto cada articulo en esta sucursal.
 *
 * Se mira un ano hacia atras y no todo el historial: lo que no se ha contado en un ano ya es
 * "nunca" para efectos de confiar en su existencia, y acotarlo evita arrastrar la tabla
 * completa de renglones de conteo.
 */
async function ultimoConteoPorArticulo(
  sucursalId: string,
  hasta: string,
): Promise<Map<string, number>> {
  const desde = new Date(Date.parse(`${hasta}T00:00:00.000Z`) - 365 * 86_400_000);
  const renglones = await prisma.inventoryCountItem.findMany({
    where: { inventoryCount: { sucursalId, date: { gte: desde } } },
    select: {
      productId: true,
      subRecipeId: true,
      inventoryCount: { select: { date: true } },
    },
    orderBy: { inventoryCount: { date: "desc" } },
  });

  const diasPorArticulo = new Map<string, number>();
  for (const r of renglones) {
    // El primero que aparece es el mas reciente; los de atras ya no lo pisan.
    const k = r.productId
      ? clave("producto", r.productId)
      : r.subRecipeId
        ? clave("subreceta", r.subRecipeId)
        : null;
    if (!k || diasPorArticulo.has(k)) continue;
    diasPorArticulo.set(k, diasEntre(r.inventoryCount.date, hasta));
  }
  return diasPorArticulo;
}

function alertaDeCompra(r: RenglonDeRotacion, diasDelConteo: number | null): Alerta {
  // El renglon de rotacion ya trae la etiqueta resuelta (KG, PZA, LT).
  const unidad = r.unitLabel;
  const detalle =
    `cobertura ${r.coberturaActual === null ? "sin datos" : diasTexto(r.coberturaActual)}, ` +
    `sugerido ${cantidad(r.compraSugerida, unidad)}`;
  return {
    clave: clave("comprar", `${r.articuloTipo}:${r.articuloId}`),
    tipo: "comprar",
    articuloNombre: r.articuloNombre,
    href: "/orders/new",
    accion: "Crear pedido",
    detalle,
    nota:
      r.enTransito > 0
        ? `${pesos(r.compraSugerida * r.unitCost)} · ya vienen ${cantidad(r.enTransito, unidad)} en camino`
        : `${pesos(r.compraSugerida * r.unitCost)} · sin pedido abierto`,
    dinero: r.compraSugerida * r.unitCost,
    confianza: confianzaPorDias(diasDelConteo),
  };
}

function alertaDeSobrestock(r: RenglonDeRotacion, diasDelConteo: number | null): Alerta {
  const unidad = r.unitLabel;
  return {
    clave: clave("no_comprar", `${r.articuloTipo}:${r.articuloId}`),
    tipo: "no_comprar",
    articuloNombre: r.articuloNombre,
    href: "/inventory/rotacion",
    accion: "Ver cobertura",
    detalle:
      `cobertura ${r.coberturaActual === null ? "sin datos" : diasTexto(r.coberturaActual)}, ` +
      `sobrestock ${cantidad(r.sobrestock, unidad)}`,
    nota: `${pesos(r.dineroDetenido)} detenidos · objetivo ${diasTexto(r.diasObjetivo)}`,
    dinero: r.dineroDetenido,
    confianza: confianzaPorDias(diasDelConteo),
  };
}

function alertaDeConteo(r: RenglonDeRotacion, diasDelConteo: number | null): Alerta {
  return {
    clave: clave("contar", `${r.articuloTipo}:${r.articuloId}`),
    tipo: "contar",
    articuloNombre: r.articuloNombre,
    href: "/inventory",
    accion: "Ir a conteo",
    detalle:
      diasDelConteo === null
        ? "nunca se ha contado en esta sucursal"
        : `ultimo conteo hace ${diasTexto(diasDelConteo)}`,
    nota: `${pesos(r.valorExistencia)} sin verificar`,
    dinero: r.valorExistencia,
    confianza: confianzaPorDias(diasDelConteo),
  };
}

/**
 * Existencia en rojo: el almacen debe producto, que es imposible.
 *
 * No se pide comprar, se pide contar. Un saldo negativo no quiere decir que falte producto:
 * quiere decir que salieron cosas que nunca entraron --produccion o transformaciones sin
 * registrar, o un conteo que quedo corto-- asi que la cantidad "sugerida" se calculo sobre un
 * numero que no existe. Sugerir una compra ahi es como pedir mercancia para tapar un error de
 * captura, y se paga de verdad.
 */
function alertaDeNegativo(r: RenglonDeRotacion, diasDelConteo: number | null): Alerta {
  const falta = Math.abs(r.existenciaActual);
  return {
    clave: clave("contar", `${r.articuloTipo}:${r.articuloId}`),
    tipo: "contar",
    articuloNombre: r.articuloNombre,
    href: "/inventory",
    accion: "Ir a conteo",
    detalle: `existencia en rojo: ${cantidad(-falta, r.unitLabel)}`,
    nota: `${pesos(falta * r.unitCost)} de diferencia · salio mas de lo que entro`,
    dinero: falta * r.unitCost,
    confianza: confianzaPorDias(diasDelConteo),
  };
}

function armarGrupo(
  tipo: GrupoDeAlertas["tipo"],
  todas: Alerta[],
  verTodasHref: string,
): GrupoDeAlertas {
  const ordenadas = [...todas].sort((a, b) => b.dinero - a.dinero);
  return {
    tipo,
    alertas: ordenadas.slice(0, POR_GRUPO),
    total: ordenadas.length,
    dinero: ordenadas.reduce((suma, a) => suma + a.dinero, 0),
    verTodasHref,
  };
}

export async function calcularAlertas(
  organizationId: string,
  sucursalId: string,
): Promise<CentroDeAlertas> {
  const hasta = hoyUTC();
  const desde = haceDias(DIAS_DE_CONSUMO);
  const desdeCompra = haceDias(DIAS_PARA_COMPRAR);

  const [rotacion, rotacionSemana, porArticulo, ultimoConteo, margen] = await Promise.all([
    computeRotacionYCobertura(organizationId, sucursalId, desde, hasta),
    // El mismo calculo sobre la ultima semana. Son dos pasadas y no una porque las dos
    // ventanas se pintan en la misma pantalla: la de comprar mira la semana y las otras el
    // mes. Van en paralelo, asi que cuestan lo que la mas lenta, no lo que las dos.
    computeRotacionYCobertura(organizationId, sucursalId, desdeCompra, hasta),
    ultimoConteoPorArticulo(sucursalId, hasta),
    prisma.inventoryCount.findFirst({
      where: { sucursalId },
      orderBy: { date: "desc" },
      select: { date: true },
    }),
    alertasDeMargen(organizationId, sucursalId, hasta),
  ]);

  // Las de precio necesitan el consumo diario que acaba de calcular Rotacion, asi que van
  // despues y no dentro del Promise.all de arriba.
  const precio = await alertasDePrecio(sucursalId, rotacion.renglones, hasta);

  const diasDelArticulo = (r: RenglonDeRotacion) =>
    porArticulo.get(clave(r.articuloTipo, r.articuloId)) ?? null;

  const comprar: Alerta[] = [];
  const noComprar: Alerta[] = [];
  const contar: Alerta[] = [];

  // Lo que hay que comprar, sobre el consumo de la ultima semana.
  for (const r of rotacionSemana.renglones) {
    // Una existencia NEGATIVA no es un faltante, es un error de captura, y no se compra para
    // taparlo: se cuenta. Esto no es un caso raro --en LA MAR TERRANOVA 131 de los 132
    // articulos "por acabarse" estan en rojo, $27,845 de compras sugeridas sobre numeros
    // imposibles-- y es justo la alerta que mas dinero puede costar si se obedece. El conteo
    // se pide abajo, sobre la ventana de 30 dias, para no pedirlo dos veces.
    if (r.existenciaActual < 0) continue;

    // Riesgo de faltante: la cobertura no alcanza para lo que tarda en llegar la reposicion.
    // Se pide que ademas haya algo que comprar: si lo que falta ya viene en camino, la compra
    // sugerida es cero y una tarjeta que diga "compra 0" no es una accion.
    if (r.estado === "riesgo_faltante" && r.compraSugerida > 0) {
      comprar.push(alertaDeCompra(r, diasDelArticulo(r)));
    }
  }

  // Y lo demas, sobre el mes.
  for (const r of rotacion.renglones) {
    const diasDelConteo = diasDelArticulo(r);

    if (r.existenciaActual < 0) {
      contar.push(alertaDeNegativo(r, diasDelConteo));
      continue;
    }

    // Sobrestock: hay mas dias guardados que los del objetivo. Se exige un piso de dinero
    // porque la cola de esta lista son decenas de articulos con veinte pesos detenidos, y eso
    // no es una decision que alguien vaya a tomar.
    if (r.estado === "sobrestock" && r.dineroDetenido >= CORTES.dineroDetenidoMinimo) {
      noComprar.push(alertaDeSobrestock(r, diasDelConteo));
    }

    // Sin contar: lo que vale la pena ir a pesar. Se exigen las dos cosas --tiempo y valor--
    // porque el tiempo solo llenaria la pantalla con los tornillos del almacen.
    const nuncaContado = diasDelConteo === null;
    if (
      r.existenciaActual > 0 &&
      r.valorExistencia >= CORTES.valorSinContarMinimo &&
      (nuncaContado || diasDelConteo >= CORTES.diasSinContar)
    ) {
      contar.push(alertaDeConteo(r, diasDelConteo));
    }
  }

  const grupos = [
    // El "Ver todas" de comprar se lleva la semana en la liga. Sin eso, la tarjeta dice una
    // cobertura y la pantalla de Rotacion abre con el mes y dice otra del mismo producto, y
    // entonces dejan de creerle a las dos.
    armarGrupo("comprar", comprar, `/inventory/rotacion?desde=${desdeCompra}&hasta=${hasta}`),
    armarGrupo("no_comprar", noComprar, "/inventory/rotacion"),
    armarGrupo("contar", contar, "/inventory"),
    armarGrupo("precio", precio, "/purchases"),
    armarGrupo("margen", margen, "/menu-engineering"),
  ];

  return {
    grupos,
    acciones: grupos.reduce((suma, g) => suma + g.alertas.length, 0),
    baseDelConteo: rotacion.basisLabel,
    diasDesdeElConteo: ultimoConteo ? diasEntre(ultimoConteo.date, hasta) : null,
    desde,
    desdeCompra,
    hasta,
  };
}
