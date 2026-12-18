import Decimal from "decimal.js";

/**
 * Impuestos de compra, calculados y nunca guardados como monto.
 *
 * Lo que se guarda son las tasas; los montos salen de ellas cada vez. Guardar los montos
 * dejaria dos fuentes de verdad que se separan en cuanto alguien corrige un precio.
 *
 * El costo del negocio es SIEMPRE el subtotal: el IVA de compras es acreditable y no es costo.
 * Por eso nada de aqui entra al costeo de recetas, al inventario ni al costo de ventas; sirve
 * para cuadrar contra la factura del proveedor y para saber cuanto hay que pagarle.
 */
export type TaxRates = {
  /** En por ciento: 16, no 0.16. */
  ivaRate: number;
  iepsRate: number;
};

export type TaxBreakdown = {
  subtotal: number;
  ieps: number;
  iva: number;
  /** Lo que se le paga al proveedor. */
  total: number;
};

/**
 * El IEPS se calcula sobre el subtotal y despues forma parte de la base del IVA, como en la
 * ley: el IVA de una cerveza se cobra sobre el precio ya con IEPS, no sobre el precio pelon.
 */
export function computeTaxes(subtotal: Decimal.Value, rates: TaxRates): TaxBreakdown {
  const base = new Decimal(subtotal);
  const ieps = base.times(rates.iepsRate).dividedBy(100);
  const iva = base.plus(ieps).times(rates.ivaRate).dividedBy(100);
  return {
    subtotal: base.toNumber(),
    ieps: ieps.toNumber(),
    iva: iva.toNumber(),
    total: base.plus(ieps).plus(iva).toNumber(),
  };
}

export function emptyBreakdown(): TaxBreakdown {
  return { subtotal: 0, ieps: 0, iva: 0, total: 0 };
}

/** Suma renglon por renglon, porque cada uno puede traer tasas distintas. */
export function sumTaxes(items: { subtotal: Decimal.Value; rates: TaxRates }[]): TaxBreakdown {
  const total = emptyBreakdown();
  for (const item of items) {
    const parcial = computeTaxes(item.subtotal, item.rates);
    total.subtotal += parcial.subtotal;
    total.ieps += parcial.ieps;
    total.iva += parcial.iva;
    total.total += parcial.total;
  }
  return total;
}

/**
 * Un monto con su IVA encima, tolerando una tasa que venga vacia o ilegible.
 *
 * Es la operacion de los modulos que capturan en neto -compras, gastos, otros ingresos- donde
 * lo que se teclea es el monto sin impuesto y el total sale de sumarlo. La tasa se valida aqui
 * y no en cada pantalla: una tasa que no es numero vale cero, nunca rompe una captura.
 */
export function conIva(subtotal: Decimal.Value, ivaRate: Decimal.Value): number {
  const puntos = Number(ivaRate);
  return computeTaxes(subtotal || 0, {
    ivaRate: Number.isFinite(puntos) ? puntos : 0,
    iepsRate: 0,
  }).total;
}

/** Para los selectores del alta de productos. La tasa libre se sigue pudiendo teclear. */
export const TASAS_IVA_COMUNES = [16, 8, 0];

/**
 * Quita el IVA de un monto que ya lo trae.
 *
 * Es la operacion que necesitan las ventas y los gastos, que se capturan en bruto: el precio
 * de carta y el total del recibo. No es restar la tasa, es dividir entre 1 mas la tasa; restar
 * 16% de un precio con IVA deja un numero que no es nada.
 */
/**
 * Lo contrario de `computeTaxes`: de un total que ya trae impuestos, saca el subtotal.
 *
 * Hace falta porque las facturas de proveedor vienen en bruto -- el papel dice $255.00, no
 * $219.83 -- y hasta ahora quien capturaba tenia que dividir a mano antes de teclear.
 *
 * No es restar las tasas. El IEPS se calcula sobre el subtotal y luego entra a la base del
 * IVA, asi que el total es subtotal x (1 + ieps) x (1 + iva) y el camino de regreso es dividir
 * entre las dos, en ese orden.
 */
export function sinImpuestos(total: Decimal.Value, rates: TaxRates): Decimal {
  const bruto = new Decimal(total);
  const conIeps = bruto.dividedBy(new Decimal(1).plus(new Decimal(rates.ivaRate || 0).dividedBy(100)));
  return conIeps.dividedBy(new Decimal(1).plus(new Decimal(rates.iepsRate || 0).dividedBy(100)));
}

export function sinIva(conIva: Decimal.Value, ivaRate: number): Decimal {
  const bruto = new Decimal(conIva);
  if (ivaRate === 0) return bruto;
  return bruto.dividedBy(new Decimal(1).plus(new Decimal(ivaRate).dividedBy(100)));
}
