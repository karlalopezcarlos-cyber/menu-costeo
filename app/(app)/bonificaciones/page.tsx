import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { monthStartDateInputValue, todayDateInputValue } from "@/lib/date-inputs";
import { buildBonificacionWhere, hayAlgunFiltro } from "@/lib/bonificaciones/consulta";
import { formatBonificacionFolio } from "@/lib/bonificaciones/folio";
import { UNIT_LABELS, type UnitValue } from "@/lib/units";
import BonificacionesTable, { type BonificacionRow } from "./BonificacionesTable";

/**
 * Bonificaciones: la mercancia que el proveedor regala.
 *
 * Un renglon por producto y no uno por documento, igual que la pestana de productos de Compras:
 * asi el buscador por producto --que es uno de los dos que se pidieron-- funciona solo, y el
 * folio lleva al documento, que es donde se agregan y se editan los renglones.
 *
 * Los filtros son un <form> que manda por GET, sin JavaScript: el filtrado pasa en la base de
 * datos y no sobre un historial completo traido a la pantalla. Eso importa mas de lo que parece
 * --las pantallas que leen todo sin filtro de fecha son justo las que se comieron la cuota de
 * transferencia del mes-- y por eso el periodo por omision es el mes en curso.
 */

// Tope de seguridad para no traerse anios de historial de un jalon.
const ROW_LIMIT = 1000;

function readParam(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

export default async function BonificacionesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireSucursalContext();
  const raw = await searchParams;

  const filters = {
    search: readParam(raw.q),
    supplier: readParam(raw.supplier),
    folio: readParam(raw.folio),
    dateFrom: readParam(raw.from),
    dateTo: readParam(raw.to),
  };
  const touched = readParam(raw.touched) === "1";

  // Sin filtros y sin que nadie haya tocado nada: el mes en curso. Un dia solo seria inutil
  // (una bonificacion casi nunca se captura el mismo dia que llego) y todo el historial seria
  // una lectura sin tope.
  const esElMesPorOmision = !touched && !hayAlgunFiltro(filters);
  const monthStart = monthStartDateInputValue();
  const today = todayDateInputValue();
  const effectiveFilters = esElMesPorOmision
    ? { ...filters, dateFrom: monthStart, dateTo: today }
    : filters;

  const where = buildBonificacionWhere(user.sucursalId, effectiveFilters);

  const [proveedores, bonificaciones, suma] = await Promise.all([
    prisma.supplier.findMany({
      where: { organizationId: user.organizationId },
      orderBy: { name: "asc" },
      select: { name: true },
    }),
    prisma.bonificacion.findMany({
      where,
      orderBy: [{ date: "desc" }, { folio: "desc" }],
      take: ROW_LIMIT,
      include: {
        product: { select: { name: true, baseUnit: true } },
        supplier: { select: { name: true } },
        warehouse: { select: { name: true } },
        createdBy: { select: { name: true, email: true } },
      },
    }),
    // El total se suma en la base y no sobre lo que se alcanzo a traer: con el tope de 1000
    // renglones, un total calculado en pantalla seria menor que lo filtrado y nadie lo notaria.
    prisma.bonificacion.aggregate({ where, _sum: { totalPrice: true }, _count: { _all: true } }),
  ]);

  const rows: BonificacionRow[] = bonificaciones.map((b) => ({
    id: b.id,
    folio: b.folio,
    folioLabel: formatBonificacionFolio(b.folio),
    invoiceFolio: b.invoiceFolio ?? "",
    fechaISO: b.date.toISOString().slice(0, 10),
    fechaLabel: b.date.toLocaleDateString("es-MX", { timeZone: "UTC" }),
    productName: b.product.name,
    supplierName: b.supplier?.name ?? "",
    almacenName: b.warehouse?.name ?? "",
    cantidadLabel: b.presentationLabel,
    unitLabel: UNIT_LABELS[b.product.baseUnit as UnitValue],
    unitCost: Number(b.computedUnitCost),
    total: Number(b.totalPrice),
    usuario: b.createdBy?.name?.trim() || b.createdBy?.email || "",
    comment: b.comment ?? "",
  }));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-neutral-900">Bonificaciones</h1>
          <p className="mt-1 max-w-2xl text-sm text-neutral-500">
            La mercancia que el proveedor regala. <strong className="font-medium">Suma al
            inventario</strong> igual que una compra, pero no genera cuenta por pagar ni le cambia
            el costo al producto.
          </p>
        </div>
        <Link
          href="/bonificaciones/new"
          className="rounded-md bg-neutral-900 px-3.5 py-2 text-sm font-medium text-white shadow-xs transition-colors hover:bg-neutral-800"
        >
          Registrar bonificacion
        </Link>
      </div>

      <form
        method="get"
        className="flex flex-wrap items-end gap-3 rounded-xl border border-neutral-200 bg-white p-3 shadow-sm"
      >
        {/* Marca que los filtros ya se usaron: sin esto, limpiar las fechas volveria a poner el
            mes en curso y pareceria que el filtro no sirve. */}
        <input type="hidden" name="touched" value="1" />
        <div>
          <label
            htmlFor="q"
            className="block pb-1 text-[11px] font-medium uppercase tracking-wider text-neutral-500"
          >
            Producto
          </label>
          <input
            id="q"
            type="text"
            name="q"
            defaultValue={filters.search}
            placeholder="Nombre del producto"
            className="w-[14rem] rounded-md border border-neutral-200 px-3 py-2 text-sm"
          />
        </div>

        <div>
          <label
            htmlFor="supplier"
            className="block pb-1 text-[11px] font-medium uppercase tracking-wider text-neutral-500"
          >
            Proveedor
          </label>
          <select
            id="supplier"
            name="supplier"
            defaultValue={filters.supplier}
            className="rounded-md border border-neutral-200 px-3 py-2 text-sm"
          >
            <option value="">Todos los proveedores</option>
            {proveedores.map((p) => (
              <option key={p.name} value={p.name}>
                {p.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label
            htmlFor="folio"
            className="block pb-1 text-[11px] font-medium uppercase tracking-wider text-neutral-500"
          >
            Folio
          </label>
          <input
            id="folio"
            type="text"
            name="folio"
            defaultValue={filters.folio}
            placeholder="BON-0001"
            className="w-[8rem] rounded-md border border-neutral-200 px-3 py-2 text-sm"
          />
        </div>

        <div>
          <label
            htmlFor="from"
            className="block pb-1 text-[11px] font-medium uppercase tracking-wider text-neutral-500"
          >
            Desde
          </label>
          <input
            id="from"
            type="date"
            name="from"
            defaultValue={effectiveFilters.dateFrom}
            className="rounded-md border border-neutral-200 px-3 py-2 text-sm"
          />
        </div>

        <div>
          <label
            htmlFor="to"
            className="block pb-1 text-[11px] font-medium uppercase tracking-wider text-neutral-500"
          >
            Hasta
          </label>
          <input
            id="to"
            type="date"
            name="to"
            defaultValue={effectiveFilters.dateTo}
            className="rounded-md border border-neutral-200 px-3 py-2 text-sm"
          />
        </div>

        <button
          type="submit"
          className="rounded-md border border-neutral-200 bg-white px-3 py-2 text-sm font-medium text-neutral-700 transition-colors hover:bg-neutral-50"
        >
          Buscar
        </button>
        {!esElMesPorOmision && (
          <Link
            href="/bonificaciones"
            className="rounded-md px-3 py-2 text-sm text-neutral-500 transition-colors hover:bg-neutral-50"
          >
            Limpiar
          </Link>
        )}
      </form>

      {esElMesPorOmision && (
        <p className="-mt-3 text-sm text-neutral-500">
          Mostrando el mes en curso ({monthStart} al {today}). Cambia las fechas para ver otro
          periodo.
        </p>
      )}

      <BonificacionesTable
        rows={rows}
        totalFiltrado={Number(suma._sum.totalPrice ?? 0)}
        cuantasFiltradas={suma._count._all}
        recortada={rows.length === ROW_LIMIT}
        rowLimit={ROW_LIMIT}
      />
    </div>
  );
}
