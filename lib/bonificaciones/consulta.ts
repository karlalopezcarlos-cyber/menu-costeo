import type { Prisma } from "@/generated/prisma/client";
import { parseBonificacionFolio } from "./folio";
import type { BonificacionListFilters } from "./filtros";

export type { BonificacionListFilters } from "./filtros";
export { hayAlgunFiltro } from "./filtros";

/**
 * El filtro de Prisma de la lista de bonificaciones.
 *
 * Dos buscadores, que son los que se pidieron: por proveedor (exacto, de un selector) y por
 * producto (texto libre). El texto libre cae tambien sobre el folio del papel porque quien
 * busca llega con el papel en la mano y teclea lo que ve, sin saber en que campo cae.
 */
export function buildBonificacionWhere(
  sucursalId: string,
  filters: BonificacionListFilters,
): Prisma.BonificacionWhereInput {
  const where: Prisma.BonificacionWhereInput = { sucursalId };

  const search = filters.search.trim();
  if (search) {
    where.OR = [
      { product: { name: { contains: search, mode: "insensitive" } } },
      { invoiceFolio: { contains: search, mode: "insensitive" } },
      { comment: { contains: search, mode: "insensitive" } },
    ];
  }

  const folioNumber = filters.folio.trim() ? parseBonificacionFolio(filters.folio) : null;
  if (folioNumber !== null) where.folio = folioNumber;

  // Un folio ya identifica un solo documento: si se busca por folio, el rango de fecha --que en
  // pantalla puede seguir diciendo "este mes"-- no debe dejarlo fuera. Misma regla que en
  // compras, y nacio del mismo susto: buscar un folio y que no apareciera.
  //
  // La fecha se guarda como medianoche UTC del dia capturado, asi que el rango se arma en UTC
  // explicito. Con la hora local del servidor, en UTC-6, el dia de hoy se quedaba fuera entero.
  if (folioNumber === null && (filters.dateFrom || filters.dateTo)) {
    where.date = {
      ...(filters.dateFrom ? { gte: new Date(`${filters.dateFrom}T00:00:00.000Z`) } : {}),
      ...(filters.dateTo ? { lte: new Date(`${filters.dateTo}T23:59:59.999Z`) } : {}),
    };
  }

  if (filters.supplier) where.supplier = { name: filters.supplier };

  return where;
}
