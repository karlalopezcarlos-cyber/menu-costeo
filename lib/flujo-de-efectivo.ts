import { prisma } from "@/lib/prisma";
import type { AccountKind } from "@/generated/prisma/client";
import { cuentasVisibles, etiquetaDeCuenta } from "@/lib/cuentas/cuentas";
import { fechaDeDia, claveDeDia } from "@/lib/cuentas/deposito";

/**
 * El estado de flujo de efectivo: de donde salio y a donde se fue el dinero, cuenta por cuenta.
 *
 * No es el Estado de Resultados con otro nombre. Aquel mide si el negocio GANA; este mide si
 * TIENE. Un mes puede cerrar con utilidad y aun asi dejarte sin con que pagar la nomina, porque
 * la utilidad cuenta la compra el dia que llega y el flujo la cuenta el dia que se paga.
 *
 * De ahi vienen las dos diferencias que mas confunden al compararlos:
 *
 *   - Una compra a credito no aparece aqui hasta que se paga, y cuando se paga aparece completa
 *     aunque sea de un mes anterior.
 *   - La comision de la terminal NO aparece como salida. El banco nunca la deposito, asi que no
 *     hubo de donde sacarla: lo que entra a la cuenta ya viene neto. En el Estado de Resultados
 *     si es un gasto, porque ahi lo que se mide es cuanto costo cobrar con tarjeta.
 *
 * Todo sale de `account_movements`, sin tablas nuevas. Esa tabla ya sabe el origen de cada peso
 * (venta, gasto, pago a proveedor, traspaso, ajuste), de que cuenta salio y que dia. Construir
 * el reporte desde ahi y no desde cada modulo por separado es lo que garantiza la identidad que
 * lo hace util:
 *
 *     SALDO FINAL = SALDO INICIAL + INGRESOS - EGRESOS
 *
 * y que ese saldo final sea exactamente el mismo numero que muestra la pantalla de Cuentas. Un
 * flujo de efectivo que no cuadra con el saldo de la cuenta no se discute: se tira.
 */

/** Lo que mueve el saldo pero no cabe en ninguna categoria con nombre. */
const AJUSTES = "Ajustes capturados a mano";
const SIN_CLASIFICAR = "Sin clasificar";

export type CuentaDelFlujo = {
  id: string;
  nombre: string;
  etiqueta: string;
  tipo: AccountKind;
  activa: boolean;
};

export type RenglonDeFlujo = {
  /** Clave estable: dos renglones pueden llamarse igual, React y el Excel necesitan distinguirlos. */
  key: string;
  label: string;
  /** Monto por cuenta, indexado por id. Toda cuenta de la seleccion viene, aunque sea en cero. */
  porCuenta: Record<string, number>;
  total: number;
};

export type SeccionDeFlujo = {
  label: string;
  /** Vacia cuando no hubo nada de este tipo en el periodo. */
  renglones: RenglonDeFlujo[];
  total: RenglonDeFlujo;
};

export type FlujoDeEfectivo = {
  organizationName: string;
  sucursalName: string;
  /** Claves YYYY-MM-DD, las mismas que viajan en la URL. */
  desde: string;
  hasta: string;
  cuentas: CuentaDelFlujo[];
  saldoInicial: RenglonDeFlujo;
  ventas: RenglonDeFlujo;
  otrosIngresos: RenglonDeFlujo;
  traspasosRecibidos: SeccionDeFlujo;
  /** Entradas a mano. Solo trae renglon cuando hubo alguna. */
  ajustesDeEntrada: RenglonDeFlujo | null;
  totalIngresos: RenglonDeFlujo;
  proveedores: SeccionDeFlujo;
  gastos: SeccionDeFlujo;
  traspasosEnviados: SeccionDeFlujo;
  ajustesDeSalida: RenglonDeFlujo | null;
  totalEgresos: RenglonDeFlujo;
  saldoFinal: RenglonDeFlujo;
  /**
   * Con cuanto terminaste contra con cuanto empezaste: ingresos menos egresos, traspasos
   * incluidos. Es lo mismo que saldo final menos saldo inicial, y tiene que serlo: si inicias
   * con 100, entran 50 y salen 25, terminas con 125 y el flujo del periodo es 25.
   *
   * Los traspasos SI cuentan aqui, aunque en el consolidado se cancelen solos. Por cuenta no
   * se cancelan: a la caja que mando dinero al banco de verdad le salio ese dinero, y un flujo
   * neto que lo ignorara no cuadraria contra su propio saldo.
   */
  flujoNeto: RenglonDeFlujo;
  /** Lo que se conto o lo que dice el banco. Null en la cuenta que no se ha capturado. */
  arqueo: Record<string, number | null>;
  /**
   * Lo contado menos lo calculado. Null mientras no haya arqueo con que comparar.
   *
   * En ese orden y no al reves: un faltante se lee en negativo, como cualquier numero que te
   * falta. Si el sistema dice 130,000 y contaste 100,000, la diferencia es -30,000.
   */
  diferencia: Record<string, number | null>;
  /** Null si falta el arqueo de aunque sea una cuenta: una suma a medias enganaria. */
  arqueoTotal: number | null;
  diferenciaTotal: number | null;
};

/** Mata el polvo de los flotantes antes de que se vea como "-0.0000001" en la diferencia. */
function redondear(valor: number): number {
  return Math.round(valor * 100) / 100;
}

function renglonVacio(key: string, label: string, cuentas: { id: string }[]): RenglonDeFlujo {
  const porCuenta: Record<string, number> = {};
  for (const c of cuentas) porCuenta[c.id] = 0;
  return { key, label, porCuenta, total: 0 };
}

function sumar(renglon: RenglonDeFlujo, accountId: string, monto: number): void {
  renglon.porCuenta[accountId] = (renglon.porCuenta[accountId] ?? 0) + monto;
  renglon.total += monto;
}

function cerrar(renglon: RenglonDeFlujo): RenglonDeFlujo {
  for (const id of Object.keys(renglon.porCuenta)) {
    renglon.porCuenta[id] = redondear(renglon.porCuenta[id]);
  }
  renglon.total = redondear(renglon.total);
  return renglon;
}

/** Suma varios renglones en uno: los totales de seccion y los grandes totales salen de aqui. */
function sumarRenglones(
  key: string,
  label: string,
  cuentas: { id: string }[],
  partes: (RenglonDeFlujo | null)[],
): RenglonDeFlujo {
  const destino = renglonVacio(key, label, cuentas);
  for (const parte of partes) {
    if (!parte) continue;
    for (const c of cuentas) destino.porCuenta[c.id] += parte.porCuenta[c.id] ?? 0;
    destino.total += parte.total;
  }
  return cerrar(destino);
}

/**
 * Agrupador: junta movimientos por nombre y los ordena por lo que mas pesa.
 *
 * De mayor a menor y no alfabetico a proposito. Quien abre Proveedores quiere ver primero a
 * quien se le fue el dinero, no a quien empieza con A.
 */
class Agrupador {
  private readonly renglones = new Map<string, RenglonDeFlujo>();

  constructor(
    private readonly prefijo: string,
    private readonly cuentas: { id: string }[],
  ) {}

  agrega(label: string, accountId: string, monto: number): void {
    let renglon = this.renglones.get(label);
    if (!renglon) {
      renglon = renglonVacio(`${this.prefijo}:${label}`, label, this.cuentas);
      this.renglones.set(label, renglon);
    }
    sumar(renglon, accountId, monto);
  }

  seccion(label: string): SeccionDeFlujo {
    const renglones = [...this.renglones.values()]
      .map(cerrar)
      .sort((a, b) => b.total - a.total || a.label.localeCompare(b.label, "es"));
    return {
      label,
      renglones,
      total: sumarRenglones(`${this.prefijo}:total`, `Total ${label.toLowerCase()}`, this.cuentas, renglones),
    };
  }
}

/**
 * Las cuentas que se pueden elegir en el reporte.
 *
 * Incluye las archivadas: una cuenta que se cerro en marzo si tuvo movimientos en febrero, y
 * dejarla fuera haria que el flujo de febrero no cuadrara con el saldo de febrero.
 */
export async function cuentasParaElFlujo(
  organizationId: string,
  sucursalId: string,
): Promise<CuentaDelFlujo[]> {
  const cuentas = await prisma.account.findMany({
    where: cuentasVisibles(organizationId, sucursalId),
    orderBy: [{ isActive: "desc" }, { kind: "asc" }, { name: "asc" }],
    select: { id: true, name: true, last4: true, kind: true, isActive: true },
  });
  return cuentas.map((c) => ({
    id: c.id,
    nombre: c.name,
    etiqueta: etiquetaDeCuenta({ nombre: c.name, ultimos4: c.last4 }),
    tipo: c.kind,
    activa: c.isActive,
  }));
}

export async function computeFlujoDeEfectivo(
  organizationId: string,
  sucursalId: string,
  desde: string,
  hasta: string,
  accountIds: string[],
): Promise<FlujoDeEfectivo> {
  const desdeFecha = fechaDeDia(desde);
  const hastaFecha = fechaDeDia(hasta);

  const [organizacion, sucursal, cuentasCrudas] = await Promise.all([
    prisma.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { name: true } }),
    prisma.sucursal.findUniqueOrThrow({ where: { id: sucursalId }, select: { name: true } }),
    prisma.account.findMany({
      // El filtro de visibilidad va aqui y no en quien llama: los ids vienen de la URL, y sin
      // esto bastaria escribir el id de una cuenta de otra sucursal para leer su dinero.
      where: { id: { in: accountIds }, ...cuentasVisibles(organizationId, sucursalId) },
      orderBy: [{ kind: "asc" }, { name: "asc" }],
      select: { id: true, name: true, last4: true, kind: true, isActive: true, openingBalance: true },
    }),
  ]);

  const cuentas: CuentaDelFlujo[] = cuentasCrudas.map((c) => ({
    id: c.id,
    nombre: c.name,
    etiqueta: etiquetaDeCuenta({ nombre: c.name, ultimos4: c.last4 }),
    tipo: c.kind,
    activa: c.isActive,
  }));
  const ids = cuentas.map((c) => c.id);

  const vacio = (): FlujoDeEfectivo => {
    const cero = (key: string, label: string) => cerrar(renglonVacio(key, label, cuentas));
    const seccionVacia = (key: string, label: string): SeccionDeFlujo => ({
      label,
      renglones: [],
      total: cero(`${key}:total`, `Total ${label.toLowerCase()}`),
    });
    return {
      organizationName: organizacion.name,
      sucursalName: sucursal.name,
      desde,
      hasta,
      cuentas,
      saldoInicial: cero("saldo-inicial", "SALDO INICIAL"),
      ventas: cero("ventas", "Ventas"),
      otrosIngresos: cero("otros-ingresos", "Otros ingresos"),
      traspasosRecibidos: seccionVacia("traspasos-recibidos", "Traspasos recibidos"),
      ajustesDeEntrada: null,
      totalIngresos: cero("total-ingresos", "TOTAL INGRESOS"),
      proveedores: seccionVacia("proveedores", "Proveedores"),
      gastos: seccionVacia("gastos", "Gastos"),
      traspasosEnviados: seccionVacia("traspasos-enviados", "Traspasos enviados"),
      ajustesDeSalida: null,
      totalEgresos: cero("total-egresos", "TOTAL EGRESOS"),
      saldoFinal: cero("saldo-final", "SALDO FINAL"),
      flujoNeto: cero("flujo-neto", "Flujo neto del periodo (sin traspasos)"),
      arqueo: {},
      diferencia: {},
      arqueoTotal: null,
      diferenciaTotal: null,
    };
  };

  if (ids.length === 0) return vacio();

  const [antes, movimientos, arqueos] = await Promise.all([
    // El saldo inicial no se captura: es el saldo de apertura de la cuenta mas todo lo que se
    // movio ANTES del periodo. Asi el reporte de cualquier mes arranca donde cerro el anterior
    // sin que nadie tenga que arrastrar el numero a mano.
    prisma.accountMovement.groupBy({
      by: ["accountId", "direction"],
      where: { accountId: { in: ids }, date: { lt: desdeFecha } },
      _sum: { amount: true },
    }),
    prisma.accountMovement.findMany({
      where: { accountId: { in: ids }, date: { gte: desdeFecha, lte: hastaFecha } },
      select: {
        accountId: true,
        direction: true,
        amount: true,
        origin: true,
        concept: true,
        transferGroupId: true,
        supplierPayment: {
          select: { expenseId: true, supplier: { select: { name: true } } },
        },
        expense: { select: { category: { select: { name: true } } } },
      },
    }),
    // El arqueo que corresponde es el del ultimo dia del periodo: es el corte que se esta
    // mirando. Los de otros dias existen y son validos, pero no son con lo que se compara este.
    prisma.arqueoDeCuenta.findMany({
      where: { accountId: { in: ids }, date: hastaFecha },
      select: { accountId: true, amount: true },
    }),
  ]);

  // La contraparte de cada traspaso se busca por id de cuenta, no leyendo el texto del
  // concepto: renombrar una cuenta partiria un renglon en dos ("Traspaso a BBVA" y "Traspaso a
  // BBVA Oro") cuando siempre fue la misma cuenta.
  const gruposDeTraspaso = [
    ...new Set(movimientos.map((m) => m.transferGroupId).filter((g): g is string => Boolean(g))),
  ];
  const patas = gruposDeTraspaso.length
    ? await prisma.accountMovement.findMany({
        where: { transferGroupId: { in: gruposDeTraspaso }, organizationId },
        select: {
          transferGroupId: true,
          accountId: true,
          account: { select: { name: true, last4: true } },
        },
      })
    : [];
  const contraparte = new Map<string, { accountId: string; etiqueta: string }[]>();
  for (const pata of patas) {
    if (!pata.transferGroupId) continue;
    const lista = contraparte.get(pata.transferGroupId) ?? [];
    lista.push({
      accountId: pata.accountId,
      etiqueta: etiquetaDeCuenta({ nombre: pata.account.name, ultimos4: pata.account.last4 }),
    });
    contraparte.set(pata.transferGroupId, lista);
  }

  const saldoInicial = renglonVacio("saldo-inicial", "SALDO INICIAL", cuentas);
  for (const c of cuentasCrudas) sumar(saldoInicial, c.id, Number(c.openingBalance));
  for (const fila of antes) {
    const monto = Number(fila._sum.amount ?? 0);
    sumar(saldoInicial, fila.accountId, fila.direction === "INGRESO" ? monto : -monto);
  }
  cerrar(saldoInicial);

  const ventas = renglonVacio("ventas", "Ventas", cuentas);
  const otrosIngresos = renglonVacio("otros-ingresos", "Otros ingresos", cuentas);
  const ajustesDeEntrada = renglonVacio("ajustes-entrada", AJUSTES, cuentas);
  const ajustesDeSalida = renglonVacio("ajustes-salida", AJUSTES, cuentas);
  const recibidos = new Agrupador("traspaso-recibido", cuentas);
  const enviados = new Agrupador("traspaso-enviado", cuentas);
  const proveedores = new Agrupador("proveedor", cuentas);
  const gastos = new Agrupador("gasto", cuentas);

  for (const m of movimientos) {
    const monto = Number(m.amount);
    const esEntrada = m.direction === "INGRESO";

    switch (m.origin) {
      case "VENTA":
        sumar(ventas, m.accountId, monto);
        break;

      case "OTRO_INGRESO":
        sumar(otrosIngresos, m.accountId, monto);
        break;

      case "TRASPASO": {
        const otra = (contraparte.get(m.transferGroupId ?? "") ?? []).find(
          (p) => p.accountId !== m.accountId,
        );
        // Sin contraparte (la otra pata se borro) queda el concepto, que ya dice "Traspaso a X":
        // peor seria perder el renglon y que el saldo final dejara de cuadrar.
        const etiqueta = otra
          ? esEntrada
            ? `Traspaso desde ${otra.etiqueta}`
            : `Traspaso a ${otra.etiqueta}`
          : m.concept;
        (esEntrada ? recibidos : enviados).agrega(etiqueta, m.accountId, monto);
        break;
      }

      case "PAGO_PROVEEDOR": {
        // Un pago a proveedor que abona a un GASTO (la renta que cobra una arrendadora dada de
        // alta como proveedor) cuenta como gasto, no como proveedor: quien lee el reporte busca
        // "Renta", no el nombre de la arrendadora. Lo demas -compras y adelantos- si va por
        // proveedor. La regla es por lo que SALDA el pago, no por el modulo donde se capturo.
        if (m.supplierPayment?.expenseId) {
          gastos.agrega(m.expense?.category?.name ?? m.concept ?? SIN_CLASIFICAR, m.accountId, monto);
        } else {
          proveedores.agrega(m.supplierPayment?.supplier.name ?? SIN_CLASIFICAR, m.accountId, monto);
        }
        break;
      }

      case "GASTO":
        // Un gasto sin tipo capturado existe y movio dinero: entra como "Sin clasificar" en vez
        // de desaparecer, porque si desaparece el saldo final deja de cuadrar y el reporte miente.
        gastos.agrega(m.expense?.category?.name ?? SIN_CLASIFICAR, m.accountId, monto);
        break;

      case "AJUSTE":
      default:
        // El `default` no es decoracion: el dia que se agregue un origen nuevo al enum, su
        // dinero cae aqui y el saldo final sigue cuadrando. Sin el, los movimientos de ese
        // origen desaparecerian del reporte en silencio, que es la unica forma de romper este
        // reporte que nadie notaria hasta que fuera tarde.
        sumar(esEntrada ? ajustesDeEntrada : ajustesDeSalida, m.accountId, monto);
        break;
    }
  }

  cerrar(ventas);
  cerrar(otrosIngresos);
  cerrar(ajustesDeEntrada);
  cerrar(ajustesDeSalida);

  const seccionRecibidos = recibidos.seccion("Traspasos recibidos");
  const seccionEnviados = enviados.seccion("Traspasos enviados");
  const seccionProveedores = proveedores.seccion("Proveedores");
  const seccionGastos = gastos.seccion("Gastos");

  const hayAjusteDeEntrada = ajustesDeEntrada.total !== 0;
  const hayAjusteDeSalida = ajustesDeSalida.total !== 0;

  const totalIngresos = sumarRenglones("total-ingresos", "TOTAL INGRESOS", cuentas, [
    ventas,
    otrosIngresos,
    seccionRecibidos.total,
    hayAjusteDeEntrada ? ajustesDeEntrada : null,
  ]);
  const totalEgresos = sumarRenglones("total-egresos", "TOTAL EGRESOS", cuentas, [
    seccionProveedores.total,
    seccionGastos.total,
    seccionEnviados.total,
    hayAjusteDeSalida ? ajustesDeSalida : null,
  ]);

  const saldoFinal = renglonVacio("saldo-final", "SALDO FINAL", cuentas);
  const flujoNeto = renglonVacio("flujo-neto", "Flujo neto del periodo", cuentas);
  for (const c of cuentas) {
    sumar(
      saldoFinal,
      c.id,
      saldoInicial.porCuenta[c.id] + totalIngresos.porCuenta[c.id] - totalEgresos.porCuenta[c.id],
    );
    // Ingresos menos egresos, sin desglosar: asi queda atado al saldo final por construccion
    // y no por coincidencia. Sumar los renglones uno por uno dejaria de cuadrar el dia que se
    // agregue un origen nuevo y alguien olvide incluirlo aqui.
    sumar(flujoNeto, c.id, totalIngresos.porCuenta[c.id] - totalEgresos.porCuenta[c.id]);
  }
  cerrar(saldoFinal);
  cerrar(flujoNeto);

  const capturado = new Map(arqueos.map((a) => [a.accountId, Number(a.amount)]));
  const arqueo: Record<string, number | null> = {};
  const diferencia: Record<string, number | null> = {};
  for (const c of cuentas) {
    const valor = capturado.get(c.id);
    arqueo[c.id] = valor ?? null;
    diferencia[c.id] = valor === undefined ? null : redondear(valor - saldoFinal.porCuenta[c.id]);
  }
  // Con una sola cuenta sin capturar el total no se suma: un consolidado al que le falta una
  // cuenta se lee como si cuadrara, y es justo cuando no cuadra.
  const completo = cuentas.length > 0 && cuentas.every((c) => arqueo[c.id] !== null);
  const arqueoTotal = completo ? redondear(cuentas.reduce((s, c) => s + (arqueo[c.id] ?? 0), 0)) : null;

  return {
    organizationName: organizacion.name,
    sucursalName: sucursal.name,
    desde,
    hasta,
    cuentas,
    saldoInicial,
    ventas,
    otrosIngresos,
    traspasosRecibidos: seccionRecibidos,
    ajustesDeEntrada: hayAjusteDeEntrada ? ajustesDeEntrada : null,
    totalIngresos,
    proveedores: seccionProveedores,
    gastos: seccionGastos,
    traspasosEnviados: seccionEnviados,
    ajustesDeSalida: hayAjusteDeSalida ? ajustesDeSalida : null,
    totalEgresos,
    saldoFinal,
    flujoNeto,
    arqueo,
    diferencia,
    arqueoTotal,
    diferenciaTotal: arqueoTotal === null ? null : redondear(arqueoTotal - saldoFinal.total),
  };
}

/** El dia de hoy en clave YYYY-MM-DD, que es como viajan las fechas en la URL y en la base. */
export function hoyEnClave(): string {
  return claveDeDia(new Date());
}

/** El primer dia del mes de una clave YYYY-MM-DD. El periodo que casi siempre se quiere ver. */
export function primeroDelMes(clave: string): string {
  return `${clave.slice(0, 7)}-01`;
}
