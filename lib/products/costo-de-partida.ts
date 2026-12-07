import Decimal from "decimal.js";
import { applyYieldFactor } from "@/lib/units";

/**
 * El costo de catalogo con que arranca un producto, ya ajustado por rendimiento.
 *
 * Es el tercer escalon de getSucursalProductCosts: se usa mientras la sucursal no tenga compras
 * de ese producto, y en cuanto capture una, la compra manda sobre el catalogo para esa sucursal.
 * Sirve para que las recetas no costeen en cero el primer dia, que es un error que no se ve:
 * la receta simplemente sale mas barata de lo que es.
 *
 * Se guarda ajustado por merma, igual que el `computedUnitCost` de una compra. Si no, un
 * producto con rendimiento menor a 100 costearia mas barato recien dado de alta que despues de
 * su primera compra AL MISMO PRECIO, y el dia que alguien comprara, el costo de la receta se
 * moveria solo sin que nadie hubiera cambiado un precio.
 *
 * Vive aqui y no en cada pantalla porque son tres los caminos que lo escriben -el alta a mano,
 * la carga masiva y lo que prueba el script- y el dia que los tres no coincidan, nadie lo
 * atribuiria a esto.
 */
export function costoDePartida(bruto: Decimal.Value, yieldPercentage: Decimal.Value): string {
  return applyYieldFactor(bruto, yieldPercentage).toDecimalPlaces(6).toString();
}
