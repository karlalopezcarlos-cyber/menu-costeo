import { prisma } from "@/lib/prisma";
import { computeInventarioAlCorte, loadKardexRows } from "@/lib/kardex";
import type { ArticuloTipo, KardexRow, KardexType } from "@/lib/kardex-types";
import {
  diasDelPeriodo,
  medirArticulo,
  redondear,
  resumirRotacion,
  type OrigenDeDias,
  type RenglonDeRotacion,
  type RotacionYCobertura,
} from "@/lib/rotacion-types";

export * from "@/lib/rotacion-types";

/**
 * Rotacion y cobertura: cuanto dura lo que hay, cuanto dinero esta detenido y que esta por
 * acabarse.
 *
 * No hay tablas nuevas de numeros: todo sale del kardex, que ya clasifica cada movimiento por
 * tipo. Esa es la razon de que los numeros cuadren con el kardex y con el inventario al corte
 * -son el mismo calculo leido de otra manera- y no haya una segunda verdad que mantener.
 *
 * La regla que ordena todo lo demas: el consumo es lo que SALIO PARA OPERAR. Comprar no es
 * consumir, y mandar algo a otra sucursal tampoco: ahi el producto sigue existiendo, nada mas
 * que en otro almacen. Si los traspasos contaran como consumo, la sucursal que surte a las
 * demas se veria con una rotacion altisima y compraria de mas todas las semanas.
 */

/** Como se clasifica cada tipo de movimiento del kardex para medir rotacion. */
const CLASIFICACION: Record<KardexType, "consumo" | "merma" | "traspaso" | "entrada"> = {
  // Lo que salio para operar. Vender un platillo, producir una salsa y limpiar un camaron
  // gastan inventario de verdad, y hay que reponerlo.
  venta: "consumo",
  produccion_salida: "consumo",
  transformacion_salida: "consumo",
  // Cortesias, consumo de personal y pruebas de cocina tambien se reponen: si no contaran, la
  // compra sugerida se quedaria corta todos los meses. Se muestran en su propia columna.
  servicio: "consumo",
  personal: "consumo",
  pruebas: "consumo",
  // La merma va aparte a proposito: es perdida, no demanda. Metida en la rotacion haria creer
  // que un producto se mueve mas de lo que se vende, y la respuesta correcta a una merma alta
  // es tirar menos, no comprar mas.
  merma: "merma",
  // El producto no se consumio: cambio de almacen.
  requisicion_salida: "traspaso",
  requisicion_entrada: "traspaso",
  // Entradas. Nunca consumo.
  compra: "entrada",
  // Lo bonificado es entrada igual que una compra: llego mercancia. Que no se haya pagado es
  // asunto del dinero, no de la rotacion, y la rotacion mide movimiento de producto. Clasificarla
  // como consumo la pondria a restar de lo que hay, que es justo al reves de lo que paso.
  bonificacion: "entrada",
  // Devolver al proveedor saca mercancia, pero NO es consumo ni merma: no se vendio y no se
  // perdio, se regreso. Va con los traspasos por la misma razon que una requisicion -el
  // producto se movio, nadie se lo comio-: contarla como consumo haria creer que ese producto
  // se demanda y la compra sugerida pediria reponer lo que justamente sobraba.
  devolucion: "traspaso",
  produccion_entrada: "entrada",
  transformacion_entrada: "entrada",
};

/** El dia anterior a `fecha`, que es donde se lee el saldo con el que arranca el periodo. */
function diaAnterior(fecha: string): string {
  return new Date(Date.parse(`${fecha}T00:00:00.000Z`) - 86_400_000).toISOString().slice(0, 10);
}

const clave = (tipo: ArticuloTipo, id: string) => `${tipo}:${id}`;

/**
 * Lo que ya se pidio a proveedor y todavia no llega, por producto.
 *
 * Se descuenta de la compra sugerida: pedir otra vez lo que viene en camino es justo como se
 * arma un sobrestock. Los pedidos parciales cuentan solo por lo que falta de recibir, y un
 * renglon que ya llego completo no aporta nada aunque su pedido siga abierto.
 */
async function cargarEnTransito(sucursalId: string): Promise<Map<string, number>> {
  const items = await prisma.purchaseOrderItem.findMany({
    where: { purchaseOrder: { sucursalId, status: "OPEN" } },
    select: { productId: true, quantity: true, receivedQuantity: true },
  });
  const porProducto = new Map<string, number>();
  for (const item of items) {
    const falta = Number(item.quantity) - Number(item.receivedQuantity ?? 0);
    if (falta <= 0) continue;
    porProducto.set(item.productId, (porProducto.get(item.productId) ?? 0) + falta);
  }
  return porProducto;
}

/** Los tres numeros de un articulo, resueltos producto -> categoria -> negocio. */
function resolverDias(
  producto: { diasObjetivo: number | null; diasReposicion: number | null; diasSeguridad: number | null } | null,
  categoria: { diasObjetivo: number | null; diasReposicion: number | null; diasSeguridad: number | null } | null,
  negocio: { diasObjetivo: number; diasReposicion: number; diasSeguridad: number },
): { diasObjetivo: number; diasReposicion: number; diasSeguridad: number; origenDias: OrigenDeDias } {
  // Se mira cada numero por separado: un producto puede traer solo sus dias objetivo y heredar
  // los otros dos. El origen que se reporta es el del objetivo, que es el que mueve la tabla.
  const objetivo = producto?.diasObjetivo ?? categoria?.diasObjetivo ?? negocio.diasObjetivo;
  const origenDias: OrigenDeDias =
    producto?.diasObjetivo != null ? "producto" : categoria?.diasObjetivo != null ? "categoria" : "negocio";
  return {
    diasObjetivo: objetivo,
    diasReposicion:
      producto?.diasReposicion ?? categoria?.diasReposicion ?? negocio.diasReposicion,
    diasSeguridad: producto?.diasSeguridad ?? categoria?.diasSeguridad ?? negocio.diasSeguridad,
    origenDias,
  };
}

/**
 * El saldo de cada dia del periodo, para sacar el inventario promedio de verdad.
 *
 * Se arranca del saldo con el que abrio el periodo y se le van sumando los movimientos dia por
 * dia. El promedio de esos saldos es lo que de verdad hubo guardado; promediar nada mas el
 * inicial y el final da otro numero cuando el mes tuvo una entrada grande, que es siempre.
 */
function promediosDiarios(
  saldoInicial: Map<string, number>,
  movimientos: KardexRow[],
  desde: string,
  dias: number,
): Map<string, number> {
  // Movimientos por dia y por articulo. La clave de dia es la etiqueta ISO del movimiento.
  const porDia = new Map<string, Map<string, number>>();
  for (const row of movimientos) {
    const dia = new Date(row.dateValue).toISOString().slice(0, 10);
    let delDia = porDia.get(dia);
    if (!delDia) {
      delDia = new Map();
      porDia.set(dia, delDia);
    }
    const k = clave(row.articuloTipo, row.articuloId);
    delDia.set(k, (delDia.get(k) ?? 0) + row.qtyDelta);
  }

  const saldo = new Map(saldoInicial);
  const suma = new Map<string, number>();
  // Todo articulo que aparezca en cualquier lado tiene que recorrer los dias, aunque hoy valga
  // cero: un producto que arranco en cero y entro a media quincena tiene promedio, no nada.
  const articulos = new Set<string>([...saldoInicial.keys()]);
  for (const delDia of porDia.values()) for (const k of delDia.keys()) articulos.add(k);

  const inicio = Date.parse(`${desde}T00:00:00.000Z`);
  for (let i = 0; i < dias; i++) {
    const dia = new Date(inicio + i * 86_400_000).toISOString().slice(0, 10);
    const delDia = porDia.get(dia);
    if (delDia) {
      for (const [k, delta] of delDia) saldo.set(k, (saldo.get(k) ?? 0) + delta);
    }
    for (const k of articulos) suma.set(k, (suma.get(k) ?? 0) + (saldo.get(k) ?? 0));
  }

  const promedio = new Map<string, number>();
  for (const k of articulos) promedio.set(k, dias > 0 ? (suma.get(k) ?? 0) / dias : 0);
  return promedio;
}

export async function computeRotacionYCobertura(
  organizationId: string,
  sucursalId: string,
  desde: string,
  hasta: string,
): Promise<RotacionYCobertura> {
  const dias = diasDelPeriodo(desde, hasta);

  const [corteFinal, corteInicial, movimientos, negocio, productos, enTransito] = await Promise.all([
    // La existencia actual cuelga del conteo mas reciente, no de arrastrar el periodo entero:
    // es el mismo numero que muestra el kardex al corte, y tiene que serlo.
    computeInventarioAlCorte(organizationId, sucursalId, hasta),
    computeInventarioAlCorte(organizationId, sucursalId, diaAnterior(desde)),
    loadKardexRows(organizationId, sucursalId, { dateFrom: desde, dateTo: hasta }),
    prisma.organization.findUniqueOrThrow({
      where: { id: organizationId },
      select: { diasObjetivo: true, diasReposicion: true, diasSeguridad: true },
    }),
    prisma.product.findMany({
      where: { organizationId, archivedAt: null },
      select: {
        id: true,
        diasObjetivo: true,
        diasReposicion: true,
        diasSeguridad: true,
        category: {
          select: {
            id: true,
            name: true,
            diasObjetivo: true,
            diasReposicion: true,
            diasSeguridad: true,
          },
        },
      },
    }),
    cargarEnTransito(sucursalId),
  ]);

  const porProducto = new Map(productos.map((p) => [p.id, p]));

  const saldoInicial = new Map<string, number>();
  for (const row of corteInicial.rows) saldoInicial.set(clave(row.articuloTipo, row.articuloId), row.saldo);

  const promedios = promediosDiarios(saldoInicial, movimientos, desde, dias);

  // Los movimientos del periodo, repartidos en sus cubetas.
  type Cubetas = { consumo: number; merma: number; compras: number; entra: number; sale: number };
  const cubetas = new Map<string, Cubetas>();
  const vacias = (): Cubetas => ({ consumo: 0, merma: 0, compras: 0, entra: 0, sale: 0 });
  for (const row of movimientos) {
    const k = clave(row.articuloTipo, row.articuloId);
    let c = cubetas.get(k);
    if (!c) {
      c = vacias();
      cubetas.set(k, c);
    }
    switch (CLASIFICACION[row.type]) {
      // Las salidas vienen en negativo del kardex; aqui se guardan en positivo porque se leen
      // como "cuanto se gasto", no como un saldo.
      case "consumo":
        c.consumo += -row.qtyDelta;
        break;
      case "merma":
        c.merma += -row.qtyDelta;
        break;
      case "traspaso":
        if (row.qtyDelta >= 0) c.entra += row.qtyDelta;
        else c.sale += -row.qtyDelta;
        break;
      case "entrada":
        if (row.type === "compra") c.compras += row.qtyDelta;
        break;
    }
  }

  const renglones: RenglonDeRotacion[] = [];

  for (const row of corteFinal.rows) {
    const k = clave(row.articuloTipo, row.articuloId);
    const c = cubetas.get(k) ?? vacias();
    const producto = row.articuloTipo === "producto" ? (porProducto.get(row.articuloId) ?? null) : null;
    const categoria = producto?.category ?? null;
    const { diasObjetivo, diasReposicion, diasSeguridad, origenDias } = resolverDias(
      producto,
      categoria,
      negocio,
    );

    const existenciaActual = row.saldo;
    const inventarioPromedio = promedios.get(k) ?? 0;
    const transito = row.articuloTipo === "producto" ? (enTransito.get(row.articuloId) ?? 0) : 0;

    const medidas = medirArticulo({
      existenciaActual,
      unitCost: row.unitCost,
      consumoPeriodo: c.consumo,
      inventarioPromedio,
      dias,
      diasObjetivo,
      diasReposicion,
      diasSeguridad,
      enTransito: transito,
      huboMovimiento:
        c.consumo !== 0 || c.merma !== 0 || c.compras !== 0 || c.entra !== 0 || c.sale !== 0,
    });

    renglones.push({
      articuloId: row.articuloId,
      articuloTipo: row.articuloTipo,
      articuloNombre: row.articuloNombre,
      categoryId: categoria?.id ?? null,
      categoryName: categoria?.name ?? null,
      unitLabel: row.unitLabel,
      existenciaActual: redondear(existenciaActual),
      existenciaNegativa: existenciaActual < 0,
      unitCost: row.unitCost,
      valorExistencia: redondear(row.valor, 2),
      consumoPeriodo: redondear(c.consumo),
      mermaPeriodo: redondear(c.merma),
      comprasPeriodo: redondear(c.compras),
      traspasosEntrada: redondear(c.entra),
      traspasosSalida: redondear(c.sale),
      inventarioPromedio: redondear(inventarioPromedio),
      promedioEstimado: corteInicial.sinConteo,
      diasObjetivo,
      diasReposicion,
      diasSeguridad,
      origenDias,
      enTransito: redondear(transito),
      ...medidas,
    });
  }

  renglones.sort((a, b) => b.dineroDetenido - a.dineroDetenido || a.articuloNombre.localeCompare(b.articuloNombre, "es"));

  return {
    renglones,
    resumen: resumirRotacion(renglones),
    dias,
    basisLabel: corteFinal.basisLabel,
    sinConteo: corteFinal.sinConteo,
    defaults: negocio,
  };
}
