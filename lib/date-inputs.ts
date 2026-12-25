import { ZONA_HORARIA } from "@/lib/format";

/**
 * Las fechas por omision de las pantallas, en la hora de Mexico y no la del servidor.
 *
 * El servidor corre en UTC. Con `new Date().toISOString()`, a partir de las 6 de la tarde en
 * Mexico "hoy" ya era maniana: quien capturaba una compra en la noche la guardaba bien y
 * despues no la encontraba, porque la lista venia filtrada a un dia que todavia no empezaba.
 * "en-CA" se usa nomas porque imprime AAAA-MM-DD, que es lo que entiende un <input type="date">.
 */

/** Hoy, en el formato que usan los <input type="date">. */
export function todayDateInputValue(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: ZONA_HORARIA });
}

/**
 * Maniana, en el mismo formato.
 *
 * Se suma el dia sobre la fecha ya convertida a hora de Mexico, no sobre la del servidor: a las
 * 7 de la noche aqui, en UTC ya es otro dia y sumarle uno daria pasado maniana.
 */
export function tomorrowDateInputValue(): string {
  const [a, m, d] = todayDateInputValue().split("-").map(Number);
  const fecha = new Date(Date.UTC(a, m - 1, d + 1));
  return fecha.toISOString().slice(0, 10);
}

/** Primer dia del mes en curso, en el mismo formato. */
export function monthStartDateInputValue(): string {
  return `${todayDateInputValue().slice(0, 7)}-01`;
}

/**
 * Hoy en Mexico, como Date a medianoche UTC.
 *
 * Es la forma en que se guardan las columnas DATE y la que hay que mandarle a sistemas de
 * fuera. Nunca `new Date()` para esto: despues de las 6 de la tarde eso ya es maniana.
 */
export function todayAsUtcDate(): Date {
  const [a, m, d] = todayDateInputValue().split("-").map(Number);
  return new Date(Date.UTC(a, m - 1, d));
}

/** El dia de ayer en Mexico, igual. Es el dia que ya cerro y se puede dar por firme. */
export function yesterdayAsUtcDate(): Date {
  const [a, m, d] = todayDateInputValue().split("-").map(Number);
  return new Date(Date.UTC(a, m - 1, d - 1));
}
