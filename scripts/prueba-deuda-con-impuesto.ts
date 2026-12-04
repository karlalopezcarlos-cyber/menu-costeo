/**
 * Lo que se le debe al proveedor por una compra.
 *
 * Esta cuenta decide dos cosas en Pagos: cuanto aparece debiendose y cuando un folio se da por
 * liquidado. Durante mucho tiempo uso el subtotal, asi que una factura con IVA se veia pagada
 * completa cuando todavia faltaba el impuesto. El caso que importa es el ultimo bloque: dentro
 * de una misma factura puede haber tasas distintas, y el impuesto se calcula por renglon.
 *
 *   npx tsx scripts/prueba-deuda-con-impuesto.ts
 */
import { loQueSeLeDebe } from "@/lib/payments/deuda";

let mal = 0;

function esperado(etiqueta: string, obtenido: number, quiero: number) {
  const bien = Math.abs(obtenido - quiero) < 0.005;
  if (!bien) mal++;
  console.error(bien ? "  ok " : "  MAL", etiqueta, "->", obtenido.toFixed(2), bien ? "" : `(queria ${quiero.toFixed(2)})`);
}

console.error("Una factura normal con IVA");
esperado("1000 + 16% IVA", loQueSeLeDebe([{ totalPrice: 1000, ivaRate: 16, iepsRate: 0 }]), 1160);
esperado("1000 + 8% IVA (frontera)", loQueSeLeDebe([{ totalPrice: 1000, ivaRate: 8, iepsRate: 0 }]), 1080);

console.error("Sin impuesto: las compras viejas quedaron en tasa 0 y no se les inventa nada");
esperado("1000 sin tasas", loQueSeLeDebe([{ totalPrice: 1000, ivaRate: 0, iepsRate: 0 }]), 1000);

console.error("Con IEPS: entra a la base del IVA, como en la ley");
esperado(
  "1000 + 26.5% IEPS + 16% IVA",
  loQueSeLeDebe([{ totalPrice: 1000, ivaRate: 16, iepsRate: 26.5 }]),
  1467.4,
);

console.error("Tasas distintas en la misma factura: por renglon, nunca sobre la suma");
esperado(
  "la cerveza (16%) y el limon (0%)",
  loQueSeLeDebe([
    { totalPrice: 1000, ivaRate: 16, iepsRate: 0 },
    { totalPrice: 500, ivaRate: 0, iepsRate: 0 },
  ]),
  1660,
);
esperado("factura vacia", loQueSeLeDebe([]), 0);

console.error("Las tasas llegan como Decimal de la base, no como numero");
esperado(
  "1000 con tasas en texto",
  loQueSeLeDebe([{ totalPrice: "1000", ivaRate: "16.00", iepsRate: "0.00" }]),
  1160,
);

if (mal > 0) {
  console.error(`\n${mal} fallas`);
  process.exit(1);
}
console.error("\ntodo bien");
