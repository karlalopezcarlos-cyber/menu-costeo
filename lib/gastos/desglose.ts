import Decimal from "decimal.js";
import { conIva } from "@/lib/taxes";

export type RenglonDeRecibo = {
  /** Lo que cuesta ese concepto antes de impuesto. */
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
 * Lo que se le paga por un gasto: su monto mas el IVA que cause.
 *
 * Igual que en compras: se captura el monto sin impuesto y el IVA se suma encima. El monto es
 * el que entra al Estado de Resultados -el IVA es acreditable y no es costo del negocio- y el
 * total es el que sale de la cuenta y el que se le debe al proveedor.
 */
export function totalDeGasto(amount: Decimal.Value, ivaRate: Decimal.Value): number {
  // Al centavo, porque es dinero que alguien paga: 90.72 al 16% da 105.2352 y lo que sale de la
  // cuenta son 105.24. El egreso ya se guardaba redondeado -- la columna es Decimal(,2)-- asi
  // que dejar este sin redondear hacia que un gasto pagado completo siguiera debiendo fracciones
  // de centavo, y en Pagos eso se acumulaba hasta verse como un centavo en rojo.
  return new Decimal(conIva(amount, ivaRate)).toDecimalPlaces(2).toNumber();
}

/**
 * De un recibo con varios conceptos: cuanto es monto, cuanto es IVA y cuanto se paga.
 *
 * Se calcula renglon por renglon porque un mismo ticket mezcla tasas: el cloro causa IVA y la
 * nomina no. Un renglon con monto cero o negativo no suma: en la captura son los renglones que
 * todavia no se llenan.
 */
export function desgloseDeRecibo(renglones: RenglonDeRecibo[]): DesgloseDeRecibo {
  let subtotal = new Decimal(0);
  let iva = new Decimal(0);

  for (const renglon of renglones) {
    const monto = new Decimal(renglon.amount || 0);
    if (monto.lte(0)) continue;
    subtotal = subtotal.plus(monto);

    const puntos = Number(renglon.ivaRate);
    if (!Number.isFinite(puntos) || puntos <= 0) continue;
    iva = iva.plus(monto.times(puntos).dividedBy(100));
  }

  return {
    subtotal: subtotal.toNumber(),
    iva: iva.toNumber(),
    total: subtotal.plus(iva).toNumber(),
  };
}
