import type { Prisma } from "@/generated/prisma/client";
import { parseNotaDeCreditoFolio } from "./folio";
import type { NotaDeCreditoListFilters } from "./filtros";

export type { NotaDeCreditoListFilters } from "./filtros";
export { hayAlgunFiltro } from "./filtros";

/**
 * El filtro de Prisma de la lista de notas de credito.
 *
 * El texto libre cae tambien sobre el folio del papel y sobre el folio de la compra acreditada,
 * porque quien busca llega con el papel en la mano y teclea lo que ve, sin saber en que campo
 * cae. Misma regla que en compras y bonificaciones.
 */
export function buildNotaDeCreditoWhere(
  sucursalId: string,
  filters: NotaDeCreditoListFilters,
): Prisma.NotaDeCreditoWhereInput {
  const where: Prisma.NotaDeCreditoWhereInput = { sucursalId };

  const search = filters.search.trim();
  if (search) {
    where.OR = [
      { items: { some: { product: { name: { contains: search, mode: "insensitive" } } } } },
      { invoiceFolio: { contains: search, mode: "insensitive" } },
      { comment: { contains: search, mode: "insensitive" } },
    ];
  }

  const folioNumber = filters.folio.trim() ? parseNotaDeCreditoFolio(filters.folio) : null;
  if (folioNumber !== null) where.folio = folioNumber;

  if (filters.tipo === "DEVOLUCION" || filters.tipo === "DESCUENTO") {
    where.tipo = filters.tipo;
  }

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
