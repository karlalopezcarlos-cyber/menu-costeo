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
