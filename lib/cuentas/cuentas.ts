import { prisma } from "@/lib/prisma";
import type { AccountKind, Prisma } from "@/generated/prisma/client";

/**
 * Las cuentas donde vive el dinero y como se saca su saldo.
 *
 * El saldo no se guarda en ninguna columna: se suma cada vez desde los movimientos sobre el
 * saldo inicial. Un saldo guardado se desincroniza el primer dia que alguien borra un
 * movimiento con el servidor a medias, y a partir de ahi nadie vuelve a confiar en el numero.
 * Sumar es barato; explicar un saldo que no cuadra, no.
 */

export type CuentaConSaldo = {
  id: string;
  nombre: string;
  tipo: AccountKind;
  banco: string | null;
  ultimos4: string | null;
  /** Null cuando la cuenta es de la empresa y se ve desde cualquier sucursal. */
  sucursalId: string | null;
  sucursalNombre: string | null;
  activa: boolean;
  saldoInicial: number;
  saldo: number;
  /**
   * El saldo contando solo lo conciliado: es contra este que se compara el estado de cuenta.
   *
   * Incluye el saldo inicial, y tiene que incluirlo: asi la resta `saldo - saldoConciliado` es
   * exactamente lo que falta por verificar. El precio de eso es que una cuenta sin nada
   * conciliado no muestra cero, muestra su saldo inicial, y eso se leyo como que la pantalla se
   * quedaba con una conciliacion que ya se habia quitado. Por eso viaja tambien `conciliados`:
   * quien lo pinta tiene que poder decir de que esta hecho el numero.
   */
  saldoConciliado: number;
  /**
   * Cuantos movimientos tiene en total. Viaja aparte de los dos de abajo porque la pregunta
   * "¿esta cuenta esta vacia?" no se contesta sumando dos cifras de conciliacion: hacerlo asi
   * ata una regla a un detalle que nada tiene que ver, y el dia que cambie una, la otra se
   * rompe en silencio.
   */
  movimientos: number;
  /**
   * Si se puede borrar de raiz: sin movimientos y sin arqueos, los mismos dos candados que
   * aplica `borrarCuenta`.
   *
   * Viaja desde aqui y no se deduce en la pantalla porque ya paso lo contrario: el boton
   * miraba solo los movimientos, se ensenaba en una cuenta que tenia otra cosa, y al darle
   * salia una pantalla de error. Un boton que se ve pero no funciona se lee como que la app
   * esta rota, no como que la regla es esa.
   */
  puedeBorrarse: boolean;
  /** Cuantos movimientos siguen sin marcar contra el estado de cuenta. */
  sinConciliar: number;
  /** Cuantos si estan marcados. Cero con un saldoConciliado distinto de cero = es el inicial. */
  conciliados: number;
  /** Lo que se queda la terminal de cada cobro, en por ciento. Cero en todo lo que no es una. */
  comisionPct: number;
  /** En que tipo de gasto cae esa comision. */
  comisionCategoriaId: string | null;
};

/**
 * Las cuentas que una sucursal puede ver: las suyas y las de la empresa.
 *
 * Una cuenta de otra sucursal no aparece nunca, ni en listas ni en traspasos. El efectivo de
 * una caja es de esa caja.
 */
export function cuentasVisibles(organizationId: string, sucursalId: string): Prisma.AccountWhereInput {
  return { organizationId, OR: [{ sucursalId }, { sucursalId: null }] };
}

export async function cargarCuentasConSaldo(
  organizationId: string,
  sucursalId: string,
  opciones: { incluirArchivadas?: boolean } = {},
): Promise<CuentaConSaldo[]> {
  const where: Prisma.AccountWhereInput = {
    ...cuentasVisibles(organizationId, sucursalId),
    ...(opciones.incluirArchivadas ? {} : { isActive: true }),
  };

  const cuentas = await prisma.account.findMany({
    where,
    orderBy: [{ isActive: "desc" }, { kind: "asc" }, { name: "asc" }],
    select: {
      id: true,
      name: true,
      kind: true,
      bank: true,
      last4: true,
      sucursalId: true,
      isActive: true,
      openingBalance: true,
      commissionRate: true,
      commissionCategoryId: true,
      sucursal: { select: { name: true } },
    },
  });
  if (cuentas.length === 0) return [];

  const ids = cuentas.map((c) => c.id);
  const [todos, conciliados, arqueos] = await Promise.all([
    prisma.accountMovement.groupBy({
      by: ["accountId", "direction"],
      where: { accountId: { in: ids } },
      _sum: { amount: true },
      _count: { _all: true },
    }),
    prisma.accountMovement.groupBy({
      by: ["accountId", "direction"],
      where: { accountId: { in: ids }, reconciledAt: { not: null } },
      _sum: { amount: true },
      _count: { _all: true },
    }),
    prisma.arqueoDeCuenta.groupBy({
      by: ["accountId"],
      where: { accountId: { in: ids } },
      _count: { _all: true },
    }),
  ]);
  const conArqueo = new Set(arqueos.map((a) => a.accountId));

  const neto = new Map<string, { saldo: number; movimientos: number }>();
  for (const fila of todos) {
    const actual = neto.get(fila.accountId) ?? { saldo: 0, movimientos: 0 };
    const monto = Number(fila._sum.amount ?? 0);
    actual.saldo += fila.direction === "INGRESO" ? monto : -monto;
    actual.movimientos += fila._count._all;
    neto.set(fila.accountId, actual);
  }

  const conciliado = new Map<string, { saldo: number; movimientos: number }>();
  for (const fila of conciliados) {
    const actual = conciliado.get(fila.accountId) ?? { saldo: 0, movimientos: 0 };
    const monto = Number(fila._sum.amount ?? 0);
    actual.saldo += fila.direction === "INGRESO" ? monto : -monto;
    actual.movimientos += fila._count._all;
    conciliado.set(fila.accountId, actual);
  }

  return cuentas.map((c) => {
    const inicial = Number(c.openingBalance);
    const n = neto.get(c.id) ?? { saldo: 0, movimientos: 0 };
    const k = conciliado.get(c.id) ?? { saldo: 0, movimientos: 0 };
    return {
      id: c.id,
      nombre: c.name,
      tipo: c.kind,
      banco: c.bank,
      ultimos4: c.last4,
      sucursalId: c.sucursalId,
      sucursalNombre: c.sucursal?.name ?? null,
      activa: c.isActive,
      saldoInicial: inicial,
      saldo: inicial + n.saldo,
      saldoConciliado: inicial + k.saldo,
      movimientos: n.movimientos,
      puedeBorrarse: n.movimientos === 0 && !conArqueo.has(c.id),
      sinConciliar: n.movimientos - k.movimientos,
      conciliados: k.movimientos,
      comisionPct: Number(c.commissionRate),
      comisionCategoriaId: c.commissionCategoryId,
    };
  });
}

/** Como se nombra una cuenta en un concepto o en la bitacora: "Banorte ****1234". */
export function etiquetaDeCuenta(cuenta: { nombre: string; ultimos4?: string | null }): string {
  return cuenta.ultimos4 ? `${cuenta.nombre} ****${cuenta.ultimos4}` : cuenta.nombre;
}

/**
 * El saldo de una cuenta al cierre de un dia: lo que habia al abrirla mas todo lo que se movio
 * hasta ese dia inclusive. Lo posterior no cuenta.
 *
 * Existe aparte de `cargarCuentasConSaldo` porque esa contesta "cuanto hay hoy" para una lista
 * de cuentas, y aqui la pregunta es otra: "cuanto deberia haber el dia que lo contaste". Un
 * ajuste tiene que medirse contra ese dia y no contra hoy, o la diferencia saldria mal en
 * cuanto haya un movimiento de por medio.
 */
export async function saldoDeCuentaAlDia(accountId: string, fecha: Date): Promise<number> {
  const [cuenta, movimientos] = await Promise.all([
    prisma.account.findUniqueOrThrow({
      where: { id: accountId },
      select: { openingBalance: true },
    }),
    prisma.accountMovement.groupBy({
      by: ["direction"],
      where: { accountId, date: { lte: fecha } },
      _sum: { amount: true },
    }),
  ]);

  let saldo = Number(cuenta.openingBalance);
  for (const fila of movimientos) {
    const monto = Number(fila._sum.amount ?? 0);
    saldo += fila.direction === "INGRESO" ? monto : -monto;
  }
  // Dos decimales: es dinero, y arrastrar el error de coma flotante haria que una diferencia
  // de cero se viera como 0.0000000001 y el ajuste se guardara igual.
  return Math.round(saldo * 100) / 100;
}
