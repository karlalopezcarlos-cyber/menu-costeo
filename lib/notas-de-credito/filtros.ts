/**
 * Los filtros de la lista de notas de credito, sin nada del servidor.
 *
 * Viven aparte de consulta.ts porque la tabla es un componente de cliente y consulta.ts importa
 * Prisma: traerse de ahi una sola constante arrastraria el cliente de la base de datos al bundle
 * del navegador. Misma separacion que en compras y bonificaciones, y por la misma razon.
 */
export type NotaDeCreditoListFilters = {
  /** Texto libre: cae sobre el producto, el folio del papel y el comentario. */
  search: string;
  /** Nombre del proveedor, exacto, como viene del selector. */
  supplier: string;
  folio: string;
  /** "", "DEVOLUCION" o "DESCUENTO". */
  tipo: string;
  dateFrom: string;
  dateTo: string;
};

export function hayAlgunFiltro(filters: NotaDeCreditoListFilters): boolean {
  return Boolean(
    filters.search.trim() ||
      filters.supplier ||
      filters.folio.trim() ||
      filters.tipo ||
      filters.dateFrom ||
      filters.dateTo,
  );
}
