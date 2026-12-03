/**
 * Como se nombra un documento por pagar.
 *
 * En Pagos a proveedores conviven dos cosas que se deben y se abonan igual, pero que se
 * identifican distinto: un folio de compra (un entero) y un gasto (un cuid). La pantalla las
 * lista juntas, las selecciona juntas y las liquida juntas, asi que necesitan una sola clave.
 *
 * Es texto y no un numero a proposito: el dia que esto vuelva a ser un entero, un gasto se
 * confundiria con el folio de compra que tenga ese mismo numero, y se abonaria la factura de
 * alguien mas. Por eso el prefijo va pegado y la clave viaja completa hasta el servidor, donde
 * se vuelve a leer con `leeClave` en vez de confiar en lo que mande el navegador.
 */

export type DocumentoPorPagar = { tipo: "folio"; folio: number } | { tipo: "gasto"; expenseId: string };

export function claveDeFolio(folio: number): string {
  return `f:${folio}`;
}

export function claveDeGasto(expenseId: string): string {
  return `g:${expenseId}`;
}

/** Devuelve null si la clave no tiene forma de clave: quien llama decide que hacer con eso. */
export function leeClave(clave: string): DocumentoPorPagar | null {
  const limpia = clave.trim();
  if (limpia.startsWith("f:")) {
    const folio = Number(limpia.slice(2));
    return Number.isInteger(folio) && folio > 0 ? { tipo: "folio", folio } : null;
  }
  if (limpia.startsWith("g:")) {
    const expenseId = limpia.slice(2);
    return expenseId.length > 0 ? { tipo: "gasto", expenseId } : null;
  }
  return null;
}

/** Lee la lista separada por comas que mandan los botones de liquidar en bloque. */
export function leeClaves(crudo: string): DocumentoPorPagar[] {
  return crudo
    .split(",")
    .map((parte) => leeClave(parte))
    .filter((d): d is DocumentoPorPagar => d !== null);
}
