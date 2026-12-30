/**
 * Cuanto credito vale una nota, y a quien se lo baja.
 *
 * Esta es la pieza que decide dinero, asi que vive aparte, no pide base de datos y se prueba
 * sola. Todo lo que la use --la pantalla de Pagos, el saldo del proveedor, el Estado de
 * Resultados-- tiene que pasar por aqui: dos formas distintas de sumar lo mismo terminan en una
 * pantalla que dice que debes $200 y otra que dice $133.
 */
import type Decimal from "decimal.js";
import { sumTaxes } from "@/lib/taxes";

export type RenglonDeNota = {
  /** Lo acreditado SIN IVA, igual que `Purchase.totalPrice`. */
  amount: Decimal.Value;
  ivaRate: Decimal.Value;
  iepsRate: Decimal.Value;
};

/**
 * Lo que la nota le baja a la deuda, CON impuesto.
 *
 * Con impuesto porque la deuda lo lleva: si la factura te cobro $200.58 con IVA y devuelves la
 * mitad, lo que dejas de deber son $100.29, no los $86.46 de subtotal. Se calcula con la misma
 * funcion que calcula la deuda de una compra (`sumTaxes`), que es lo unico que garantiza que
 * los dos numeros se puedan restar sin dejar centavos sueltos.
 */
export function creditoDeLaNota(renglones: RenglonDeNota[]): number {
  return sumTaxes(
    renglones.map((r) => ({
      subtotal: r.amount,
      rates: { ivaRate: Number(r.ivaRate), iepsRate: Number(r.iepsRate) },
    })),
  ).total;
}

/** Lo que la nota le baja al COSTO del periodo: sin impuesto, porque el costo nunca lo lleva. */
export function costoQueDeshace(renglones: { amount: Decimal.Value }[]): number {
  return renglones.reduce((suma, r) => suma + Number(r.amount ?? 0), 0);
}
