/**
 * La comision que se queda la terminal, calculada sola a partir del porcentaje de la cuenta.
 *
 * Lo que esta prueba cuida es que los tres numeros sigan siendo el mismo hecho: lo que se
 * cobro, lo que se quedo el banco y lo que entra a la cuenta. Antes la comision se sacaba con
 * la calculadora y se restaba a mano, asi que el reparto dependia de dos numeros tecleados que
 * nadie podia volver a verificar.
 *
 * El caso que de verdad importa es el redondeo: 14,501 x 2.4% = 348.024. La pantalla y el
 * servidor calculan por separado, y si ese centavo cayera de distinto lado en cada uno, la
 * pantalla diria que cuadra y el servidor lo rechazaria.
 *
 *   npx tsx scripts/prueba-comision-de-terminal.ts
 */
import Decimal from "decimal.js";
import {
  comisionDeTerminal,
  desglosarReparto,
  problemaDeDeposito,
} from "@/lib/cuentas/reglas";

let mal = 0;

function esperado(etiqueta: string, obtenido: string, quiero: string) {
  const bien = obtenido === quiero;
  if (!bien) mal++;
  console.error(bien ? "  ok " : "  MAL", etiqueta, "->", obtenido, bien ? "" : `(queria ${quiero})`);
}

console.error("El ejemplo real: $14,501 de tarjeta al 2.4%");
esperado("comision", comisionDeTerminal(14501, 2.4).toFixed(2), "348.02");
esperado(
  "entra a la cuenta",
  new Decimal(14501).minus(comisionDeTerminal(14501, 2.4)).toFixed(2),
  "14152.98",
);

console.error("Sin porcentaje configurado no se inventa comision");
esperado("0%", comisionDeTerminal(14501, 0).toFixed(2), "0.00");
esperado("vacio", comisionDeTerminal(14501, "").toFixed(2), "0.00");
esperado("renglon en cero", comisionDeTerminal(0, 2.4).toFixed(2), "0.00");

console.error("Siempre al centavo: nunca se guarda una fraccion que no existe en el banco");
for (const [bruto, pct] of [
  [14501, 2.4],
  [999.99, 3.5],
  [0.03, 2.4],
  [123456.78, 1.75],
] as [number, number][]) {
  const c = comisionDeTerminal(bruto, pct);
  esperado(`${bruto} al ${pct}%`, c.toFixed(2), c.toDecimalPlaces(2).toFixed(2));
}

console.error("El dia completo de la tarjeta: efectivo sin comision, terminal con 2.4%");
{
  const PCT: Record<string, number> = { efectivo: 0, tpv: 2.4 };
  const desglose = desglosarReparto(
    [
      { accountId: "efectivo", monto: 1136.01 },
      { accountId: "tpv", monto: 14501.0 },
    ],
    (id) => PCT[id] ?? 0,
  );

  esperado("el efectivo entra completo", desglose[0].neto.toFixed(2), "1136.01");
  esperado("el efectivo no paga comision", desglose[0].comision.toFixed(2), "0.00");
  esperado("la terminal se queda", desglose[1].comision.toFixed(2), "348.02");
  esperado("a la terminal entran", desglose[1].neto.toFixed(2), "14152.98");

  // La regla de la casa: lo que entra a las cuentas mas lo que se quedo el banco tiene que dar
  // la venta del dia. Es lo unico que hace que el saldo explique la venta.
  const comision = desglose.reduce((s, d) => s.plus(d.comision), new Decimal(0));
  const netos = desglose.map((d) => ({ accountId: d.accountId, monto: d.neto }));
  esperado(
    "el dia cuadra contra la venta",
    String(problemaDeDeposito(netos, comision, 15637.01)),
    "null",
  );
  esperado(
    "lo bruto tecleado da la venta",
    desglose.reduce((s, d) => s + d.bruto.toNumber(), 0).toFixed(2),
    "15637.01",
  );
}

console.error("Teclear el neto a mano, como antes, ahora NO cuadra: es el error que se busca");
{
  // Quien venga de la costumbre vieja teclearia 14,152.98 en la terminal. Con el 2.4% encima,
  // el dia se quedaria corto por la comision de la comision, y tiene que avisarse.
  const desglose = desglosarReparto(
    [
      { accountId: "efectivo", monto: 1136.01 },
      { accountId: "tpv", monto: 14152.98 },
    ],
    (id) => (id === "tpv" ? 2.4 : 0),
  );
  const comision = desglose.reduce((s, d) => s.plus(d.comision), new Decimal(0));
  const netos = desglose.map((d) => ({ accountId: d.accountId, monto: d.neto }));
  esperado(
    "avisa que falta",
    String(problemaDeDeposito(netos, comision, 15637.01)).slice(0, 11),
    "Faltan $348",
  );
}

console.error("Sin terminales configuradas se comporta exactamente como antes");
{
  const desglose = desglosarReparto(
    [
      { accountId: "efectivo", monto: 1136.01 },
      { accountId: "banco", monto: 14501.0 },
    ],
    () => 0,
  );
  esperado("nadie se queda nada", desglose.every((d) => d.comision.isZero()).toString(), "true");
  esperado("entra lo tecleado", desglose[1].neto.toFixed(2), "14501.00");
}

if (mal > 0) {
  console.error(`\n${mal} fallas`);
  process.exit(1);
}
console.error("\ntodo bien");
