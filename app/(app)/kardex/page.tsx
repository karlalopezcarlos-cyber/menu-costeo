import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { monthStartDateInputValue, todayDateInputValue } from "@/lib/date-inputs";
import {
  computeInventarioAlCorte,
  computeKardexOpening,
  computeKardexTotals,
  filterKardexRows,
  loadKardexRows,
} from "@/lib/kardex";
import { readKardexFilters } from "@/lib/kardex-filters";
import KardexTable from "./KardexTable";
import InventarioAlCorteTable from "./InventarioAlCorteTable";
import VistaTabs from "./VistaTabs";
import FiltroDeAlmacen from "../_components/FiltroDeAlmacen";
import { almacenesAlCapturar } from "@/lib/almacenes/captura";
import { almacenesVisibles } from "@/lib/almacenes/permiso";

// Tope de renglones en pantalla. El Excel no lo trae: ahi si se baja todo lo filtrado.
const ROW_LIMIT = 2000;

export default async function KardexPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireSucursalContext();
  const visibles = almacenesVisibles(user);
  const raw = await searchParams;
  const readParam = (key: string) => {
    const value = raw[key];
    return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
  };
  const filters = readKardexFilters(readParam);
  const touched = readParam("touched") === "1";
  const vista = readParam("vista") === "corte" ? "corte" : "movimientos";

  // Por omision, el mes en curso.
  const isDefaultMonth = !touched && !filters.dateFrom && !filters.dateTo;
  const monthStart = monthStartDateInputValue();
  const today = todayDateInputValue();
  const dateFrom = filters.dateFrom || monthStart;
  const dateTo = filters.dateTo || today;

  // El inventario al corte es otra pregunta: no "que paso en el periodo" sino "cuanto deberia
  // haber hoy". Nada del periodo aplica, asi que se corta aqui y se consulta aparte.
  if (vista === "corte") {
    const corteFecha = readParam("corte") || today;
    const [corte, { almacenes, recortada }] = await Promise.all([
      computeInventarioAlCorte(user.organizationId, user.sucursalId, corteFecha, {
        warehouseId: filters.almacen || null,
        visibles,
      }),
      almacenesAlCapturar(user.organizationId, user.sucursalId, undefined, visibles),
    ]);
    return (
      <div className="space-y-6">
        <Encabezado />
        <VistaTabs vista="corte" />
        <form className="flex flex-wrap items-end gap-3">
          <input type="hidden" name="vista" value="corte" />
          <label className="flex flex-col gap-1 text-xs font-medium uppercase tracking-wide text-neutral-500">
            Inventario al dia
            <input
              type="date"
              name="corte"
              defaultValue={corteFecha}
              max={today}
              className="rounded-md border border-neutral-200 px-3 py-2 text-sm font-normal normal-case tracking-normal text-neutral-900"
            />
          </label>
          <FiltroDeAlmacen almacenes={almacenes} valor={filters.almacen} recortada={recortada} />
          <button
            type="submit"
            className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-neutral-800"
          >
            Ver
          </button>
          <a
            href={`/api/export/inventario-corte?corte=${corteFecha}${filters.almacen ? `&almacen=${filters.almacen}` : ""}`}
            className="rounded-md border border-neutral-200 px-4 py-2 text-sm font-medium text-neutral-700 transition-colors hover:bg-neutral-50"
          >
            Descargar Excel
          </a>
        </form>
        <InventarioAlCorteTable
          rows={corte.rows}
          basisLabel={corte.basisLabel}
          sinConteo={corte.sinConteo}
          fecha={corteFecha}
        />
      </div>
    );
  }

  const [allRows, products, subrecetas, usuarios, { almacenes, recortada }] = await Promise.all([
    loadKardexRows(user.organizationId, user.sucursalId, {
      articuloId: filters.articuloId || undefined,
      dateFrom,
      dateTo,
      warehouseId: filters.almacen || null,
      visibles,
    }),
    prisma.product.findMany({
      where: { organizationId: user.organizationId, archivedAt: null },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    // Las subrecetas llevan inventario propio, asi que tambien se pueden seguir una por una.
    // Los PLU no: un platillo de menu no se almacena, se arma al servirlo.
    prisma.recipe.findMany({
      where: { organizationId: user.organizationId, archivedAt: null, isMenuItem: false },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    prisma.user.findMany({
      where: { organizationId: user.organizationId, isActive: true },
      orderBy: { name: "asc" },
      select: { name: true, firstName: true, lastName: true, email: true },
    }),
    almacenesAlCapturar(user.organizationId, user.sucursalId, undefined, visibles),
  ]);

  const filtered = filterKardexRows(allRows, filters);
  const totals = computeKardexTotals(filtered);
  const rows = filtered.slice(0, ROW_LIMIT);

  // El saldo inicial y el corrido solo tienen sentido con un producto a la vez.
  const opening = filters.articuloId
    ? await computeKardexOpening(
        user.organizationId,
        user.sucursalId,
        filters.articuloId,
        dateFrom,
        { warehouseId: filters.almacen || null, visibles },
      )
    : null;
  const productName = filters.articuloId
    ? (products.find((p) => p.id === filters.articuloId)?.name ??
      subrecetas.find((r) => r.id === filters.articuloId)?.name ??
      null)
    : null;

  const userNames = [
    ...new Set(
      usuarios
        .map((u) => [u.firstName, u.lastName].filter(Boolean).join(" ").trim() || u.name || u.email)
        .filter(Boolean),
    ),
  ].sort((a, b) => a.localeCompare(b));

  return (
    <div className="space-y-6">
      <Encabezado />
      <VistaTabs vista="movimientos" />

      <KardexTable
        rows={rows}
        totals={totals}
        filters={filters}
        almacenes={almacenes}
        almacenesRecortados={recortada}
        products={products}
        subrecetas={subrecetas}
        users={userNames}
        opening={opening}
        productName={productName}
        isDefaultMonth={isDefaultMonth}
        defaultFrom={monthStart}
        defaultTo={today}
        truncated={filtered.length > ROW_LIMIT}
      />
    </div>
  );
}

function Encabezado() {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4 border-b border-neutral-200 pb-5">
      <div>
        <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-brand-500">
          Analisis
        </p>
        <h1 className="mt-1.5 text-2xl font-semibold tracking-tight text-neutral-900">Kardex</h1>
        <p className="mt-1 max-w-3xl text-sm text-neutral-500">
          Todo lo que entro y salio de inventario, movimiento por movimiento, con quien lo capturo
          y a que hora. Elige un producto para ver su saldo corrido, o cambia a Inventario al corte
          para ver cuanto deberia haber hoy de todo.
        </p>
      </div>
    </div>
  );
}
