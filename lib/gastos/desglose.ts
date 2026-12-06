import Decimal from "decimal.js";
import { sinIva } from "@/lib/taxes";

export type RenglonDeRecibo = {
  /** Lo que dice el recibo por ese concepto, con el IVA ya dentro. */
  amount: Decimal.Value;
  /** En por ciento: 16, no 0.16. */
  ivaRate: Decimal.Value;
};

export type DesgloseDeRecibo = {
  subtotal: number;
  iva: number;
  total: number;
};

/**
 * De lo que dice un recibo, que parte es subtotal y que parte es IVA.
 *
 * Al reves que en compras: alla se captura el subtotal y el impuesto se suma encima, aqui se
 * captura lo que esta impreso y el impuesto ya viene dentro, asi que sale dividiendo. Restar el
 * 16% a un monto que ya trae IVA deja un numero que no es nada, y ese numero es el que entra al
 * Estado de Resultados.
 *
 * Se calcula renglon por renglon porque un mismo ticket mezcla tasas: el cloro causa IVA y la
 * nomina no. Un renglon con monto cero o negativo no suma: en la captura son los renglones que
 * todavia no se llenan.
 */
export function desgloseDeRecibo(renglones: RenglonDeRecibo[]): DesgloseDeRecibo {
  let total = new Decimal(0);
  let iva = new Decimal(0);

  for (const renglon of renglones) {
    const monto = new Decimal(renglon.amount || 0);
    if (monto.lte(0)) continue;
    total = total.plus(monto);

    const puntos = Number(renglon.ivaRate);
    if (!Number.isFinite(puntos) || puntos <= 0) continue;
    iva = iva.plus(monto.minus(sinIva(monto, puntos)));
  }

  return { subtotal: total.minus(iva).toNumber(), iva: iva.toNumber(), total: total.toNumber() };
}
