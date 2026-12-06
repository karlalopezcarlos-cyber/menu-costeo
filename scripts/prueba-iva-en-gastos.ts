/**
 * El IVA de un gasto, que se suma encima del monto igual que en una compra.
 *
 * El monto que se captura es lo que cuesta el concepto antes de impuesto, y es el que entra al
 * Estado de Resultados: el IVA de gastos es acreditable y no es costo del negocio. Lo que sale
 * de la cuenta y lo que se le debe al proveedor es el monto con su IVA.
 *
 * El caso que de verdad importa es el del recibo con varias tasas: sacarle el 16% al total
 * seria cobrarle impuesto a la nomina, que no lo causa.
 *
 *   npx tsx scripts/prueba-iva-en-gastos.ts
 */
import { desgloseDeRecibo, totalDeGasto } from "@/lib/gastos/desglose";

let mal = 0;

function esperado(etiqueta: string, obtenido: string, quiero: string) {
  const bien = obtenido === quiero;
  if (!bien) mal++;
  console.error(bien ? "  ok " : "  MAL", etiqueta, "->", obtenido, bien ? "" : `(queria ${quiero})`);
}

console.error("Un renglon: el IVA se suma encima del monto");
esperado("1000 al 16%", totalDeGasto(1000, 16).toFixed(2), "1160.00");
esperado("1000 al 8% (frontera)", totalDeGasto(1000, 8).toFixed(2), "1080.00");

console.error("Sin tasa: la nomina, un recibo sin factura. No se le inventa impuesto");
esperado("1000 al 0%", totalDeGasto(1000, 0).toFixed(2), "1000.00");
esperado("tasa vacia", totalDeGasto(1000, "").toFixed(2), "1000.00");

console.error("No es dividir: un monto sin IVA al 16% sube, no baja");
esperado("1160 al 16%", totalDeGasto(1160, 16).toFixed(2), "1345.60");

console.error("Las partes tienen que volver a dar el total, al centavo");
for (const [monto, tasa] of [
  [1234.56, 16],
  [999.99, 16],
  [0.03, 16],
  [7777.77, 8],
] as [number, number][]) {
  const d = desgloseDeRecibo([{ amount: monto, ivaRate: tasa }]);
  esperado(
    `${monto} al ${tasa}% suma`,
    (Number(d.subtotal.toFixed(2)) + Number(d.iva.toFixed(2))).toFixed(2),
    d.total.toFixed(2),
  );
  esperado(`${monto} al ${tasa}% deja el monto intacto`, d.subtotal.toFixed(2), monto.toFixed(2));
}

console.error("Un ticket con varios conceptos: el impuesto sale renglon por renglon");
{
  // Cloro y fabuloso causan IVA; la nomina no. Sacarle el 16% al total le cobraria impuesto.
  const d = desgloseDeRecibo([
    { amount: 100, ivaRate: 16 },
    { amount: 200, ivaRate: 16 },
    { amount: 1000, ivaRate: 0 },
  ]);
  esperado("tres renglones, monto", d.subtotal.toFixed(2), "1300.00");
  esperado("tres renglones, IVA", d.iva.toFixed(2), "48.00");
  esperado("tres renglones, total", d.total.toFixed(2), "1348.00");
}

console.error("Los renglones a medio llenar no suman: son los que todavia no se capturan");
{
  const d = desgloseDeRecibo([
    { amount: 100, ivaRate: 16 },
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
