/**
 * El IVA de un gasto, que se saca al reves que el de una compra.
 *
 * En compras se captura el subtotal y el impuesto se suma encima. En gastos se captura lo que
 * dice el recibo, con el IVA ya dentro, asi que el subtotal sale dividiendo. Restar el 16% a un
 * monto que ya trae IVA deja un numero que no es nada, y ese numero es el que entra al Estado
 * de Resultados.
 *
 * El caso que de verdad importa es el ultimo: las dos partes tienen que volver a dar el total
 * del recibo al centavo. Si no, la pantalla muestra un desglose que no suma lo que se pago.
 *
 *   npx tsx scripts/prueba-iva-en-gastos.ts
 */
import Decimal from "decimal.js";
import { sinIva } from "@/lib/taxes";
import { desgloseDeRecibo } from "@/lib/gastos/desglose";

let mal = 0;

/** Lo mismo que hace la pantalla de gastos: del total del recibo, que es subtotal y que es IVA. */
function desglose(total: Decimal.Value, tasa: number) {
  const bruto = new Decimal(total);
  const subtotal = sinIva(bruto, tasa);
  return { subtotal, iva: bruto.minus(subtotal), total: bruto };
}

function esperado(etiqueta: string, obtenido: string, quiero: string) {
  const bien = obtenido === quiero;
  if (!bien) mal++;
  console.error(bien ? "  ok " : "  MAL", etiqueta, "->", obtenido, bien ? "" : `(queria ${quiero})`);
}

console.error("Un recibo con IVA: el monto capturado ya lo trae dentro");
{
  const d = desglose(1160, 16);
  esperado("1160 al 16%, subtotal", d.subtotal.toFixed(2), "1000.00");
  esperado("1160 al 16%, IVA", d.iva.toFixed(2), "160.00");
}
{
  const d = desglose(1080, 8);
  esperado("1080 al 8% (frontera), subtotal", d.subtotal.toFixed(2), "1000.00");
  esperado("1080 al 8% (frontera), IVA", d.iva.toFixed(2), "80.00");
}

console.error("Sin tasa: nomina, un recibo sin factura. No se le inventa impuesto");
{
  const d = desglose(1000, 0);
  esperado("1000 al 0%, subtotal", d.subtotal.toFixed(2), "1000.00");
  esperado("1000 al 0%, IVA", d.iva.toFixed(2), "0.00");
}

console.error("No es restar la tasa: restar 16% de 1160 daria 974.40, y eso no es nada");
esperado("1160 al 16% no da 974.40", desglose(1160, 16).subtotal.toFixed(2), "1000.00");

console.error("Las dos partes tienen que volver a dar el total del recibo, al centavo");
for (const [total, tasa] of [
  [1234.56, 16],
  [999.99, 16],
  [0.03, 16],
  [7777.77, 8],
] as [number, number][]) {
  const d = desglose(total, tasa);
  const suma = new Decimal(d.subtotal.toFixed(2)).plus(d.iva.toFixed(2));
  esperado(`${total} al ${tasa}% vuelve a sumar`, suma.toFixed(2), new Decimal(total).toFixed(2));
}

console.error("Un ticket con varios conceptos: el impuesto se saca renglon por renglon");
{
  // Cloro y fabuloso causan IVA; la nomina del renglon de abajo no. Sacar el 16% del total
  // seria cobrarle impuesto a la nomina.
  const d = desgloseDeRecibo([
    { amount: 116, ivaRate: 16 },
    { amount: 232, ivaRate: 16 },
    { amount: 1000, ivaRate: 0 },
  ]);
  esperado("tres renglones, total", d.total.toFixed(2), "1348.00");
  esperado("tres renglones, IVA", d.iva.toFixed(2), "48.00");
  esperado("tres renglones, subtotal", d.subtotal.toFixed(2), "1300.00");
}

console.error("Los renglones a medio llenar no suman: son los que todavia no se capturan");
{
  const d = desgloseDeRecibo([
    { amount: 116, ivaRate: 16 },
    { amount: "", ivaRate: 16 },
    { amount: 0, ivaRate: 16 },
  ]);
  esperado("solo cuenta el lleno, total", d.total.toFixed(2), "116.00");
  esperado("solo cuenta el lleno, IVA", d.iva.toFixed(2), "16.00");
}
esperado("recibo vacio", desgloseDeRecibo([]).total.toFixed(2), "0.00");

if (mal > 0) {
  console.error(`\n${mal} fallas`);
  process.exit(1);
}
console.error("\ntodo bien");
