import { prisma } from "@/lib/prisma";
import { UNIT_LABELS, type UnitValue } from "@/lib/units";
import type { RenglonDeRotacion } from "@/lib/rotacion";
import { pesos, type Alerta } from "./tipos";

/**
 * "El proveedor subio el precio": la ultima compra de un articulo salio mas cara que la
 * anterior.
 *
 * Es la unica alerta del centro que no mira el almacen sino el papel. No hay estimacion ni
 * modelo: son dos compras capturadas, una al lado de la otra. Lo unico que se calcula es a
 * cuanto sale ese aumento al mes, y para eso se usa el consumo que ya midio Rotacion --el
 * mismo numero de las otras tarjetas-- porque un peso mas en algo que se gasta a diario no se
 * parece a un peso mas en algo que se compra una vez al ano.
 */

export const CORTES_PRECIO = {
  /** Debajo de esto es ruido de mercado, no una subida que haya que ir a negociar. */
  subidaMinima: 8,
  /** La compra nueva tiene que ser reciente: una subida de hace tres meses ya no es noticia. */
  diasDeVentana: 30,
  /** Cuanto hacia atras se busca con que comparar. */
  diasDeHistorial: 180,
  /** Y la subida tiene que pesar al mes lo suficiente para que valga la pena una llamada. */
  impactoMinimo: 150,
  /**
   * Arriba de esto la "subida" casi siempre es una captura con la presentacion equivocada
   * --una caja cobrada como pieza-- y no un proveedor que subio el doble. Se sigue ensenando,
   * porque ese error tambien hay que corregirlo y de hecho es mas urgente: un costo unitario
   * mal capturado envenena el costeo de todos los platillos que usan ese insumo. Lo que
   * cambia es lo que dice la tarjeta.
   */
  sospechosaArriba: 100,
};

type CompraParaComparar = {
  productId: string;
  productName: string;
  unitLabel: string;
  purchaseDate: Date;
  costoUnitario: number;
  cantidad: number;
  proveedor: string | null;
};

function aNumero(d: unknown): number {
  return Number(d);
}

/**
 * Las compras del periodo, ya ordenadas de la mas nueva a la mas vieja por articulo.
 *
 * Se piden las dos cosas en una sola consulta y se agrupan en memoria: son los renglones de
 * medio ano de UNA sucursal, no una tabla entera, y partirlo en dos viajes por producto seria
 * cientos de consultas para el mismo dato.
 */
async function comprasRecientes(
  sucursalId: string,
  desde: Date,
): Promise<Map<string, CompraParaComparar[]>> {
  const compras = await prisma.purchase.findMany({
    where: { sucursalId, purchaseDate: { gte: desde } },
    orderBy: [{ purchaseDate: "desc" }, { createdAt: "desc" }],
    select: {
      productId: true,
      purchaseDate: true,
      computedUnitCost: true,
      totalPrice: true,
      product: { select: { name: true, baseUnit: true } },
      supplier: { select: { name: true } },
    },
  });

  const porProducto = new Map<string, CompraParaComparar[]>();
  for (const c of compras) {
    const costoUnitario = aNumero(c.computedUnitCost);
    // La cantidad en unidad base se deduce del propio renglon en vez de convertir la
    // presentacion: el costo unitario YA es por unidad base, asi que la division es exacta y
    // no vuelve a pasar por la tabla de equivalencias.
    const cantidad = costoUnitario > 0 ? aNumero(c.totalPrice) / costoUnitario : 0;
    const lista = porProducto.get(c.productId);
    const renglon: CompraParaComparar = {
      productId: c.productId,
      productName: c.product.name,
      unitLabel: UNIT_LABELS[c.product.baseUnit as UnitValue] ?? c.product.baseUnit,
      purchaseDate: c.purchaseDate,
      costoUnitario,
      cantidad,
      proveedor: c.supplier?.name ?? null,
    };
    if (lista) lista.push(renglon);
    else porProducto.set(c.productId, [renglon]);
  }
  return porProducto;
}

function precio(n: number): string {
  return n.toLocaleString("es-MX", {
    style: "currency",
    currency: "MXN",
    maximumFractionDigits: 2,
  });
}

export async function alertasDePrecio(
  sucursalId: string,
  renglones: RenglonDeRotacion[],
  hasta: string,
): Promise<Alerta[]> {
  const finDeHoy = Date.parse(`${hasta}T00:00:00.000Z`);
  const desde = new Date(finDeHoy - CORTES_PRECIO.diasDeHistorial * 86_400_000);
  const corteDeNovedad = finDeHoy - CORTES_PRECIO.diasDeVentana * 86_400_000;

  const porProducto = await comprasRecientes(sucursalId, desde);

  // El consumo diario sale de Rotacion, que ya se calculo para las otras tarjetas: aqui solo
  // se busca el renglon del articulo.
  const consumoPorProducto = new Map<string, number>();
  for (const r of renglones) {
    if (r.articuloTipo === "producto") consumoPorProducto.set(r.articuloId, r.consumoDiario);
  }

  const alertas: Alerta[] = [];
  for (const [productId, compras] of porProducto) {
    const nueva = compras[0];
    if (!nueva || nueva.purchaseDate.getTime() < corteDeNovedad) continue;
    if (nueva.costoUnitario <= 0) continue;

    // Con que comparar: la compra anterior que de verdad sea anterior. Dos renglones del
    // mismo dia son la misma entrega capturada en partes, no un cambio de precio.
    const anterior = compras.find(
      (c) => c.purchaseDate.getTime() < nueva.purchaseDate.getTime() && c.costoUnitario > 0,
    );
    if (!anterior) continue;

    const subida = nueva.costoUnitario - anterior.costoUnitario;
    if (subida <= 0) continue;
    const subidaPct = (subida / anterior.costoUnitario) * 100;
    if (subidaPct < CORTES_PRECIO.subidaMinima) continue;

    // Cuanto pesa al mes. Con consumo medido se usa ese; sin el --un articulo que no se
    // descuenta de almacen-- se usa lo que se compro, que es lo unico que se sabe de cierto.
    const consumoMensual = (consumoPorProducto.get(productId) ?? 0) * 30;
    const volumen = consumoMensual > 0 ? consumoMensual : nueva.cantidad;
    const impacto = subida * volumen;
    if (impacto < CORTES_PRECIO.impactoMinimo) continue;

    const unidad = nueva.unitLabel.toLowerCase();
    const cambioDeProveedor =
      nueva.proveedor && anterior.proveedor && nueva.proveedor !== anterior.proveedor;

    // Arriba del corte de sospecha no se dice cuanto cuesta al mes, y es a proposito: ese
    // numero se calcula con el costo unitario nuevo, que es justo el que no se cree. Poner
    // "$4,875 al mes" junto a "puede estar mal capturada" seria afirmar y desmentir en el
    // mismo renglon. Se sigue usando para ordenar --algo hay que usar-- pero no se afirma.
    const sospechosa = subidaPct > CORTES_PRECIO.sospechosaArriba;
    const notas: string[] = sospechosa
      ? ["revisa la captura: una subida asi casi siempre es la presentacion equivocada"]
      : [
          `${pesos(impacto)} al mes` +
            (consumoMensual > 0 ? "" : " sobre lo que compraste, que no se descuenta de almacen"),
        ];
    if (cambioDeProveedor) {
      // Decirlo cambia a quien le reclamas: no subio "el" proveedor, cambiaste de proveedor.
      notas.push(`cambio de proveedor: antes ${anterior.proveedor}, ahora ${nueva.proveedor}`);
    } else if (nueva.proveedor) {
      notas.push(nueva.proveedor);
    }

    alertas.push({
      clave: `precio:producto:${productId}`,
      tipo: "precio",
      articuloNombre: nueva.productName,
      href: `/purchases?q=${encodeURIComponent(nueva.productName)}`,
      accion: "Ver compras",
      detalle:
        `de ${precio(anterior.costoUnitario)} a ${precio(nueva.costoUnitario)} por ${unidad}, ` +
        `+${subidaPct.toFixed(1)}%`,
      nota: notas.join(" · "),
      dinero: impacto,
      // Esta alerta no cuelga de ningun conteo: son dos facturas. Es el unico tipo que puede
      // decir "alta" sin que importe hace cuanto se conto.
      confianza: "alta",
    });
  }

  return alertas;
}
