import Decimal from "decimal.js";

/**
 * El importe con letra, como lo piden las ordenes de compra y los recibos en Mexico.
 *
 * No es adorno: la letra es lo que evita que alguien le agregue un cero al numero despues de
 * firmado. Por eso va completa, en mayusculas y con los centavos en forma de quebrado, que es
 * la convencion que todo mundo reconoce: "(MIL DOSCIENTOS PESOS 50/100 M.N.)".
 */

const UNIDADES = [
  "CERO", "UNO", "DOS", "TRES", "CUATRO", "CINCO", "SEIS", "SIETE", "OCHO", "NUEVE",
  "DIEZ", "ONCE", "DOCE", "TRECE", "CATORCE", "QUINCE", "DIECISEIS", "DIECISIETE",
  "DIECIOCHO", "DIECINUEVE", "VEINTE", "VEINTIUNO", "VEINTIDOS", "VEINTITRES",
  "VEINTICUATRO", "VEINTICINCO", "VEINTISEIS", "VEINTISIETE", "VEINTIOCHO", "VEINTINUEVE",
];

const DECENAS = ["", "", "VEINTE", "TREINTA", "CUARENTA", "CINCUENTA", "SESENTA", "SETENTA", "OCHENTA", "NOVENTA"];

const CENTENAS = [
  "", "CIENTO", "DOSCIENTOS", "TRESCIENTOS", "CUATROCIENTOS", "QUINIENTOS",
  "SEISCIENTOS", "SETECIENTOS", "OCHOCIENTOS", "NOVECIENTOS",
];

/**
 * 0 a 999, siempre apocopado: el "UNO" final se vuelve "UN".
 *
 * En esta funcion todo lo que se escribe va seguido de un sustantivo masculino -- PESOS, MIL,
 * MILLONES --, y en espanol eso obliga el apocope: "VEINTIUN MIL", "CIENTO UN PESOS", nunca
 * "veintiuno mil".
 */
function menorAMil(n: number): string {
  if (n === 0) return "";
  if (n === 100) return "CIEN";

  const centena = Math.floor(n / 100);
  const resto = n % 100;
  const partes: string[] = [];
  if (centena > 0) partes.push(CENTENAS[centena]);

  if (resto > 0) {
    if (resto < 30) {
      partes.push(resto === 1 ? "UN" : resto === 21 ? "VEINTIUN" : UNIDADES[resto]);
    } else {
      const decena = Math.floor(resto / 10);
      const unidad = resto % 10;
      partes.push(
        unidad === 0 ? DECENAS[decena] : `${DECENAS[decena]} Y ${unidad === 1 ? "UN" : UNIDADES[unidad]}`,
      );
    }
  }
  return partes.join(" ");
}

/** La parte entera, en letra y en mayusculas. Hasta 999,999,999. */
export function enteroALetras(n: number): string {
  const entero = Math.floor(Math.abs(n));
  if (entero === 0) return "CERO";
  if (entero > 999_999_999) return entero.toLocaleString("es-MX");

  const millones = Math.floor(entero / 1_000_000);
  const miles = Math.floor((entero % 1_000_000) / 1000);
  const resto = entero % 1000;

  const partes: string[] = [];
  if (millones === 1) partes.push("UN MILLON");
  else if (millones > 1) partes.push(`${menorAMil(millones)} MILLONES`);

  if (miles === 1) partes.push("MIL");
  else if (miles > 1) partes.push(`${menorAMil(miles)} MIL`);

  if (resto > 0) partes.push(menorAMil(resto));

  return partes.join(" ");
}

/**
 * El importe completo como va en el papel: "(MIL DOSCIENTOS PESOS 50/100 M.N.)".
 *
 * Los centavos NO se escriben con letra a proposito: el quebrado sobre 100 es la forma que se
 * usa en Mexico y la que un contador espera leer.
 */
export function importeConLetra(monto: Decimal.Value): string {
  // Decimal y no aritmetica de punto flotante: 1234.995 * 100 en JavaScript da 123499.49, y
  // de ahi saldria "mil doscientos treinta y cuatro pesos 99/100" en un papel que se firma.
  const valor = new Decimal(monto ?? 0);
  const negativo = valor.isNegative();
  const redondeado = valor.abs().toDecimalPlaces(2);
  const pesos = redondeado.floor().toNumber();
  const centavos = redondeado.minus(pesos).times(100).round().toNumber();

  const moneda = pesos === 1 ? "PESO" : "PESOS";
  const letra = `${enteroALetras(pesos)} ${moneda} ${String(centavos).padStart(2, "0")}/100 M.N.`;
  return negativo ? `(MENOS ${letra})` : `(${letra})`;
}
