/**
 * Los filtros de la lista de bonificaciones, sin nada del servidor.
 *
 * Viven aparte de consulta.ts porque la tabla es un componente de cliente y consulta.ts importa
 * Prisma: traerse de ahi una sola constante arrastraria el cliente de la base de datos al bundle
 * del navegador. Misma separacion que en compras, y por la misma razon.
 */
export type BonificacionListFilters = {
  /** Texto libre: cae sobre el nombre del producto y sobre el folio del papel. */
  search: string;
  /** Nombre del proveedor, exacto, como viene del selector. */
  supplier: string;
  folio: string;
  dateFrom: string;
  dateTo: string;
};

export function hayAlgunFiltro(filters: BonificacionListFilters): boolean {
  return Boolean(
    filters.search.trim() ||
      filters.supplier ||
      filters.folio.trim() ||
      filters.dateFrom ||
      filters.dateTo,
  );
}
