import type Decimal from "decimal.js";
import { sumTaxes } from "@/lib/taxes";

/** Un renglon de compra tal como sale de la base: subtotal y sus tasas congeladas. */
export type RenglonDeCompra = {
  /** El subtotal sin impuesto, que es como lo guarda `Purchase.totalPrice`. */
  totalPrice: Decimal.Value;
  ivaRate: Decimal.Value;
  iepsRate: Decimal.Value;
};

/**
 * Lo que se le debe al proveedor por una compra: el subtotal MAS sus impuestos.
 *
 * `Purchase.totalPrice` es el subtotal sin impuesto, y para el costo eso es lo correcto: el IVA
 * de compras es acreditable y no es costo, por eso no entra al costeo ni al inventario. Pero no
 * es lo que hay que pagarle. El proveedor cobra lo que dice la factura.
 *
 * Pagos uso el subtotal durante mucho tiempo, y eso dejaba dos cosas mal al mismo tiempo: un
 * folio con IVA se veia pagado completo cuando todavia faltaba el impuesto, y el saldo del
 * proveedor salia corto. Los gastos nunca tuvieron el problema -se capturan con IVA incluido-,
 * asi que el gran total de un proveedor venia mezclando dos bases distintas.
 *
 * Se calcula renglon por renglon y no sobre la suma, porque dentro de una misma factura puede
 * haber tasas distintas: la cerveza y el limon vienen en el mismo papel.
 */
export function loQueSeLeDebe(renglones: RenglonDeCompra[]): number {
  return sumTaxes(
    renglones.map((r) => ({
      subtotal: r.totalPrice,
      rates: { ivaRate: Number(r.ivaRate), iepsRate: Number(r.iepsRate) },
    })),
  ).total;
}
