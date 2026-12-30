/**
 * El folio de una nota de credito (NC-0007).
 *
 * Serie propia, como la de bonificaciones y por la misma razon: una nota de credito no es una
 * compra, y compartir contador haria que la serie de compras saltara numeros sin que nada los
 * explique.
 */
export function formatNotaDeCreditoFolio(folio: number): string {
  return `NC-${String(folio).padStart(4, "0")}`;
}

export function parseNotaDeCreditoFolio(value: string): number | null {
  const match = /^(?:NC-)?0*(\d+)$/i.exec(value.trim());
  if (!match) return null;
  const parsed = Number(match[1]);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}
