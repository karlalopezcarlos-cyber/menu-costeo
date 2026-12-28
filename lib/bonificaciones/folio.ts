/**
 * El folio de una bonificacion (BON-0007).
 *
 * Serie propia y no la de compras: una bonificacion no es una compra, y compartir contador haria
 * que la serie de compras saltara numeros sin que nada los explique.
 */
export function formatBonificacionFolio(folio: number): string {
  return `BON-${String(folio).padStart(4, "0")}`;
}

export function parseBonificacionFolio(value: string): number | null {
  const match = /^(?:BON-)?0*(\d+)$/i.exec(value.trim());
  if (!match) return null;
  const parsed = Number(match[1]);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}
