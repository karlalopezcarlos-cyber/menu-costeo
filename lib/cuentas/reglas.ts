import Decimal from "decimal.js";

/**
 * Las reglas del deposito, sin base de datos de por medio.
 *
 * Vive aparte de deposito.ts porque esto lo necesita tambien la pantalla, y deposito.ts
 * importa Prisma: una sola linea de ese import arrastra medio Node al navegador.
 */

/** Un centavo arriba o abajo es redondeo, no un faltante. */
export const TOLERANCIA_DEPOSITO = 0.05;

export type RenglonDeposito = { accountId: string; monto: Decimal.Value };

/**
 * Lo que se queda la terminal de un cobro, redondeado al centavo.
 *
 * Se redondea aqui y en un solo lugar, no en la pantalla por un lado y en el servidor por otro:
 * el centavo que sale de 14,501 x 2.4% = 348.024 tiene que caer del mismo lado en los dos, o la
 * pantalla diria que cuadra y el servidor lo rechazaria.
 */
export function comisionDeTerminal(bruto: Decimal.Value, porcentaje: Decimal.Value): Decimal {
  const monto = new Decimal(bruto || 0);
  const pct = new Decimal(porcentaje || 0);
  if (monto.lte(0) || pct.lte(0)) return new Decimal(0);
  return monto.times(pct).dividedBy(100).toDecimalPlaces(2);
}

/** Un renglon del reparto ya desglosado: lo que se cobro, lo que se quedo el banco, lo que entra. */
export type RenglonDesglosado = {
  accountId: string;
  /** Lo que se cobro con esa tarjeta: el numero que teclea quien reparte. */
  bruto: Decimal;
  /** Lo que la terminal se queda, calculado con el porcentaje configurado en la cuenta. */
  comision: Decimal;
  /** Lo que de verdad llega a la cuenta, y por lo tanto el movimiento que se registra. */
  neto: Decimal;
};

/**
 * Parte el reparto en lo que entra a cada cuenta y lo que se quedo cada terminal.
 *
 * Quien reparte teclea lo que se COBRO, que es el numero que tiene a la mano -lo dice el corte
 * de la terminal-, no lo que el banco va a depositar dos dias despues. Antes habia que sacar la
 * comision con la calculadora y restarsela uno mismo; de ahi salia un numero tecleado a mano
 * que nadie podia volver a verificar.
 */
export function desglosarReparto(
  renglones: RenglonDeposito[],
  porcentajePorCuenta: (accountId: string) => Decimal.Value,
): RenglonDesglosado[] {
  return renglones.map((r) => {
    const bruto = new Decimal(r.monto || 0);
    const comision = comisionDeTerminal(bruto, porcentajePorCuenta(r.accountId));
    return { accountId: r.accountId, bruto, comision, neto: bruto.minus(comision) };
  });
}

/**
 * Null cuando el deposito cuadra; el texto del problema cuando no.
 *
 * Lo repartido mas la comision tiene que dar la venta del dia. La comision existe justo para
 * que una venta con tarjeta pueda cuadrar: el banco deposita menos de lo que se vendio, y sin
 * un lugar donde poner esa diferencia la unica salida seria mentir en el reparto.
 */
export function problemaDeDeposito(
  renglones: RenglonDeposito[],
  comision: Decimal.Value,
  ventaDelDiaTotal: Decimal.Value,
): string | null {
  const venta = new Decimal(ventaDelDiaTotal);
  if (venta.lte(0)) return "Ese dia no tiene venta capturada: no hay nada que depositar.";

  const utiles = renglones.filter((r) => r.accountId && new Decimal(r.monto || 0).gt(0));
  if (utiles.length === 0) return "Elige al menos una cuenta y cuanto le toca.";

  const cuentas = new Set(utiles.map((r) => r.accountId));
  if (cuentas.size !== utiles.length) return "Hay una cuenta repetida: junta los dos renglones en uno.";

  const com = new Decimal(comision || 0);
  if (com.isNegative()) return "La comision no puede ser negativa.";

  const repartido = utiles.reduce((suma, r) => suma.plus(new Decimal(r.monto)), new Decimal(0));
  const diferencia = repartido.plus(com).minus(venta);
  if (diferencia.abs().lte(TOLERANCIA_DEPOSITO)) return null;

  return diferencia.isNegative()
    ? `Faltan $${diferencia.abs().toFixed(2)} por repartir: ese dia se vendieron $${venta.toFixed(2)}.`
    : `Sobran $${diferencia.toFixed(2)}: estas mandando mas de lo que se vendio ese dia ($${venta.toFixed(2)}).`;
}
