import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { listSuppliersForCapture } from "@/lib/suppliers";
import { formatNotaDeCreditoFolio } from "@/lib/notas-de-credito/folio";
import { creditoDeLaNota } from "@/lib/notas-de-credito/credito";
import {
  buildNotaDeCreditoWhere,
  hayAlgunFiltro,
  type NotaDeCreditoListFilters,
} from "@/lib/notas-de-credito/consulta";
import { formatMoney } from "@/lib/format";
import { formatPurchaseFolio } from "@/lib/purchases/folio";

/**
 * La lista de notas de credito.
 *
 * Los filtros viajan en la URL y se resuelven en el servidor, no en un componente de cliente:
 * asi un filtro se puede compartir pegando el link --que es como se pide "mandame las del mes"--
 * y la pantalla no tiene que traerse el historial entero al navegador para filtrarlo ahi.
 */
export default async function NotasDeCreditoPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireSucursalContext();
  const sp = await searchParams;
  const uno = (clave: string) => {
    const valor = sp[clave];
    return (Array.isArray(valor) ? valor[0] : valor) ?? "";
  };

  const filters: NotaDeCreditoListFilters = {
    search: uno("search"),
    supplier: uno("supplier"),
    folio: uno("folio"),
    tipo: uno("tipo"),
    dateFrom: uno("dateFrom"),
    dateTo: uno("dateTo"),
  };

  const [notas, suppliers] = await Promise.all([
    prisma.notaDeCredito.findMany({
      where: buildNotaDeCreditoWhere(user.sucursalId, filters),
      orderBy: [{ date: "desc" }, { folio: "desc" }],
      take: 300,
      select: {
        id: true,
        folio: true,
        tipo: true,
        date: true,
        invoiceFolio: true,
        purchaseFolio: true,
        comment: true,
        supplier: { select: { name: true } },
        ingreso: { select: { account: { select: { name: true } } } },
        items: {
          select: { amount: true, ivaRate: true, iepsRate: true, product: { select: { name: true } } },
        },
        _count: { select: { documents: true } },
      },
    }),
    listSuppliersForCapture(user.organizationId),
  ]);

  const total = notas.reduce((suma, n) => suma + creditoDeLaNota(n.items), 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-neutral-900">
            Notas de credito
          </h1>
          <p className="mt-1 max-w-3xl text-sm text-neutral-500">
            Lo que el proveedor te acredita. Baja lo que le debes y, cuando es devolucion de
            mercancia, tambien la saca del inventario.
          </p>
        </div>
        <Link
          href="/notas-de-credito/new"
          className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-neutral-800"
        >
          Registrar nota de credito
        </Link>
      </div>

      <form className="grid gap-3 rounded-xl border border-neutral-200 bg-white p-4 shadow-sm sm:grid-cols-2 lg:grid-cols-6">
        <div className="space-y-1 lg:col-span-2">
          <label htmlFor="search" className="text-xs font-medium text-neutral-500">
            Buscar
          </label>
          <input
            id="search"
            name="search"
            type="text"
            defaultValue={filters.search}
            placeholder="Producto, folio del papel, comentario"
            className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="supplier" className="text-xs font-medium text-neutral-500">
            Proveedor
          </label>
          <select
            id="supplier"
            name="supplier"
            defaultValue={filters.supplier}
            className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
          >
            <option value="">Todos</option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.name}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <label htmlFor="tipo" className="text-xs font-medium text-neutral-500">
            Clase
          </label>
          <select
            id="tipo"
            name="tipo"
            defaultValue={filters.tipo}
            className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
          >
            <option value="">Las dos</option>
            <option value="DEVOLUCION">Devolucion</option>
            <option value="DESCUENTO">Descuento</option>
          </select>
        </div>
        <div className="space-y-1">
          <label htmlFor="dateFrom" className="text-xs font-medium text-neutral-500">
            Desde
          </label>
          <input
            id="dateFrom"
            name="dateFrom"
            type="date"
            defaultValue={filters.dateFrom}
            className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="dateTo" className="text-xs font-medium text-neutral-500">
            Hasta
          </label>
          <input
            id="dateTo"
            name="dateTo"
            type="date"
            defaultValue={filters.dateTo}
            className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
          />
        </div>
        <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-6">
          <button
            type="submit"
            className="rounded-md border border-neutral-200 bg-white px-3 py-2 text-sm font-medium text-neutral-700 transition-colors hover:bg-neutral-50"
          >
            Filtrar
          </button>
          {hayAlgunFiltro(filters) && (
            <Link
              href="/notas-de-credito"
              className="rounded-md px-3 py-2 text-sm font-medium text-neutral-500 transition-colors hover:bg-neutral-50"
            >
              Limpiar
            </Link>
          )}
        </div>
      </form>

      {notas.length === 0 ? (
        <p className="rounded-xl border border-dashed border-neutral-200 px-4 py-10 text-center text-sm text-neutral-500">
          {hayAlgunFiltro(filters)
            ? "No hay notas de credito con esos filtros."
            : "Todavia no hay notas de credito en esta sucursal."}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white shadow-sm">
          <table className="w-full text-sm">
            <thead className="border-b border-neutral-200 bg-neutral-50 text-left text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-500">
              <tr>
                <th className="px-4 py-3">Folio</th>
                <th className="px-4 py-3">Fecha</th>
                <th className="px-4 py-3">Clase</th>
                <th className="px-4 py-3">Proveedor</th>
                <th className="px-4 py-3">Que acredita</th>
                <th className="px-4 py-3">Compra</th>
                <th className="px-4 py-3 text-right">Credito</th>
                <th className="px-4 py-3">El dinero</th>
              </tr>
            </thead>
            <tbody>
              {notas.map((nota) => {
                const nombres = nota.items
                  .map((i) => i.product?.name)
                  .filter(Boolean)
                  .slice(0, 3)
                  .join(", ");
                const sobran = nota.items.filter((i) => i.product).length - 3;
                return (
                  <tr key={nota.id} className="border-t border-neutral-100">
                    <td className="whitespace-nowrap px-4 py-3">
                      <Link
                        href={`/notas-de-credito/${nota.folio}`}
                        className="font-medium text-neutral-900 underline underline-offset-2"
                      >
                        {formatNotaDeCreditoFolio(nota.folio)}
                      </Link>
                      {nota._count.documents > 0 && (
                        <span className="ml-1 text-xs text-neutral-400" title="Tiene evidencia">
                          ·
                        </span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-neutral-500">
                      {nota.date.toLocaleDateString("es-MX", { timeZone: "UTC" })}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <span
                        className={`rounded px-1.5 py-0.5 text-xs font-medium ${
                          nota.tipo === "DEVOLUCION"
                            ? "bg-rose-50 text-rose-700"
                            : "bg-amber-50 text-amber-700"
                        }`}
                      >
                        {nota.tipo === "DEVOLUCION" ? "Devolucion" : "Descuento"}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-neutral-700">{nota.supplier?.name ?? "—"}</td>
                    <td className="px-4 py-3 text-neutral-500">
                      {nombres || nota.comment || "Descuento sobre la factura"}
                      {sobran > 0 && <span className="text-neutral-400"> +{sobran}</span>}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-neutral-500">
                      {nota.purchaseFolio === null ? (
                        <span className="text-neutral-400">saldo a favor</span>
                      ) : (
                        <Link
                          href={`/purchases/${nota.purchaseFolio}`}
                          className="underline underline-offset-2"
                        >
                          {formatPurchaseFolio(nota.purchaseFolio)}
                        </Link>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right font-medium text-neutral-900">
                      {formatMoney(creditoDeLaNota(nota.items))}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-neutral-500">
                      {nota.ingreso
                        ? `Entro a ${nota.ingreso.account.name}`
                        : "Bajo lo que se le debe"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot className="border-t border-neutral-200 bg-neutral-50">
              <tr>
                <td colSpan={6} className="px-4 py-3 text-right text-xs font-medium uppercase tracking-[0.08em] text-neutral-500">
                  Total acreditado
                </td>
                <td className="whitespace-nowrap px-4 py-3 text-right font-semibold text-neutral-900">
                  {formatMoney(total)}
                </td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}
