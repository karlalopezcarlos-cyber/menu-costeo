"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { formatMoney } from "@/lib/format";
import { deleteExpenseGroup } from "./actions";
import type {
  ExpenseInvoiceFilters,
  ExpenseInvoiceRow,
  ExpenseSupplierTotal,
} from "@/lib/gastos/facturas";
import type { DesgloseDeRecibo } from "@/lib/gastos/desglose";

export default function ExpenseInvoicesTable({
  rows,
  bySupplier,
  invoiceCount,
  desglose,
  supplierOptions,
  filters,
  isDefaultMonth,
  defaultFrom,
  defaultTo,
}: {
  rows: ExpenseInvoiceRow[];
  bySupplier: ExpenseSupplierTotal[];
  invoiceCount: number;
  /** Monto sin IVA, IVA y lo pagado, de todo lo filtrado. */
  desglose: DesgloseDeRecibo;
  supplierOptions: string[];
  filters: ExpenseInvoiceFilters;
  isDefaultMonth: boolean;
  defaultFrom: string;
  defaultTo: string;
}) {
  const router = useRouter();
  const pathname = usePathname();

  const [pending, startTransition] = useTransition();
  const [borrando, setBorrando] = useState<string | null>(null);
  const [bloqueo, setBloqueo] = useState<string | null>(null);

  const [searchInput, setSearchInput] = useState(filters.search);
  const [dateFrom, setDateFrom] = useState(isDefaultMonth ? defaultFrom : filters.dateFrom);
  const [dateTo, setDateTo] = useState(isDefaultMonth ? defaultTo : filters.dateTo);
  const [supplierFilter, setSupplierFilter] = useState(filters.supplier);

  function navigate(next: Partial<ExpenseInvoiceFilters>) {
    const merged: ExpenseInvoiceFilters = {
      search: next.search ?? searchInput,
      dateFrom: next.dateFrom ?? dateFrom,
      dateTo: next.dateTo ?? dateTo,
      supplier: next.supplier ?? supplierFilter,
    };
    const params = new URLSearchParams();
    params.set("tab", "facturas");
    if (merged.search.trim()) params.set("q", merged.search.trim());
    if (merged.dateFrom) params.set("from", merged.dateFrom);
    if (merged.dateTo) params.set("to", merged.dateTo);
    if (merged.supplier) params.set("supplier", merged.supplier);
    // En cuanto se toca un filtro ya no se vuelve a imponer el mes por omision, para poder ver
    // todo el historial si se limpian las fechas. Mismo criterio que en Compras.
    params.set("touched", "1");
    router.push(`${pathname}?${params.toString()}`, { scroll: false });
  }

  useEffect(() => {
    if (searchInput === filters.search) return;
    const timeout = setTimeout(() => navigate({ search: searchInput }), 350);
    return () => clearTimeout(timeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchInput]);

  function eliminar(row: ExpenseInvoiceRow) {
    const queEs = row.sinFolio ? `el gasto "${row.label}"` : `la factura ${row.label}`;
    const cuantos =
      row.lineCount === 1 ? "su concepto" : `sus ${row.lineCount} conceptos`;
    if (
      !confirm(
        `¿Eliminar ${queEs} de ${row.supplierName ?? "sin proveedor"}?\n\n` +
          `Se borran ${cuantos} por ${formatMoney(row.desglose.total)}, y con ellos la salida de ` +
          `dinero de la cuenta si se habia pagado. Esta accion no se puede deshacer.`,
      )
    ) {
      return;
    }
    setBloqueo(null);
    setBorrando(row.key);
    startTransition(async () => {
      const resultado = await deleteExpenseGroup(row.expenseIds);
      setBorrando(null);
      if (resultado?.error) setBloqueo(resultado.error);
    });
  }

  return (
    <div className="space-y-3">
      {bloqueo && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          {bloqueo}
        </p>
      )}
      <div className="flex flex-wrap items-end gap-3">
        <input
          type="text"
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          placeholder="Buscar factura, concepto o proveedor..."
          className="w-full max-w-xs rounded-md border border-neutral-200 px-3 py-2 text-sm"
        />
        <div className="space-y-1">
          <label htmlFor="expInvoiceFrom" className="text-xs font-medium text-neutral-500">
            Desde
          </label>
          <input
            id="expInvoiceFrom"
            type="date"
            value={dateFrom}
            onChange={(e) => {
              setDateFrom(e.target.value);
              navigate({ dateFrom: e.target.value });
            }}
            className="rounded-md border border-neutral-200 px-3 py-2 text-sm"
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="expInvoiceTo" className="text-xs font-medium text-neutral-500">
            Hasta
          </label>
          <input
            id="expInvoiceTo"
            type="date"
            value={dateTo}
            onChange={(e) => {
              setDateTo(e.target.value);
              navigate({ dateTo: e.target.value });
            }}
            className="rounded-md border border-neutral-200 px-3 py-2 text-sm"
          />
        </div>
        {(dateFrom || dateTo) && (
          <button
            type="button"
            onClick={() => {
              setDateFrom("");
              setDateTo("");
              navigate({ dateFrom: "", dateTo: "" });
            }}
            className="text-sm text-neutral-500 hover:underline"
          >
            Limpiar fechas
          </button>
        )}
        <div className="space-y-1">
          <label htmlFor="expInvoiceSupplier" className="text-xs font-medium text-neutral-500">
            Proveedor
          </label>
          <select
            id="expInvoiceSupplier"
            value={supplierFilter}
            onChange={(e) => {
              setSupplierFilter(e.target.value);
              navigate({ supplier: e.target.value });
            }}
            className="rounded-md border border-neutral-200 px-3 py-2 text-sm"
          >
            <option value="">Todos los proveedores</option>
            {supplierOptions.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-neutral-200 bg-white p-4 shadow-sm">
          <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-neutral-500">
            Facturas
          </p>
          <p className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-neutral-900">
            {invoiceCount}
          </p>
          <p className="mt-1 text-xs text-neutral-500">En el periodo filtrado</p>
        </div>
        <div className="rounded-xl border border-neutral-200 bg-white p-4 shadow-sm">
          <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-neutral-500">
            Total gastado
          </p>
          <p className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-neutral-900">
            {formatMoney(desglose.subtotal)}
          </p>
          {/* El numero grande es el monto sin IVA, que es el que entra al Estado de Resultados.
              Lo que salio de la caja va abajo, y solo cuando hubo impuesto de por medio. */}
          {desglose.iva !== 0 ? (
            <p className="mt-1 text-xs text-neutral-500">
              Subtotal sin IVA · IVA {formatMoney(desglose.iva)} ·{" "}
              <span className="font-medium text-neutral-700">
                a pagar {formatMoney(desglose.total)}
              </span>
            </p>
          ) : (
            <p className="mt-1 text-xs text-neutral-500">Suma de todas las facturas</p>
          )}
        </div>
        <div className="rounded-xl border border-neutral-200 bg-white p-4 shadow-sm">
          <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-neutral-500">
            Proveedores
          </p>
          <p className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-neutral-900">
            {bySupplier.length}
          </p>
          <p className="mt-1 text-xs text-neutral-500">Distintos en el periodo</p>
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-sm">
        <table className="w-full text-sm">
          <thead className="border-b border-neutral-200 bg-neutral-50 text-left text-neutral-500">
            <tr>
              <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">
                Proveedor
              </th>
              <th className="px-4 py-3 text-right text-[11px] font-semibold uppercase tracking-[0.08em]">
                Facturas
              </th>
              <th className="px-4 py-3 text-right text-[11px] font-semibold uppercase tracking-[0.08em]">
                Subtotal
              </th>
              <th className="px-4 py-3 text-right text-[11px] font-semibold uppercase tracking-[0.08em]">
                A pagar
              </th>
            </tr>
          </thead>
          <tbody>
            {bySupplier.length === 0 && (
              <tr>
                <td colSpan={4} className="px-4 py-6 text-center text-neutral-400">
                  No hay gastos en el periodo.
                </td>
              </tr>
            )}
            {bySupplier.map((supplier) => (
              <tr
                key={supplier.supplierName}
                className="border-t border-neutral-100 transition-colors hover:bg-neutral-50"
              >
                <td className="px-4 py-3">{supplier.supplierName}</td>
                <td className="px-4 py-3 text-right tabular-nums text-neutral-500">
                  {supplier.invoiceCount}
                </td>
                <td className="px-4 py-3 text-right tabular-nums text-neutral-500">
                  {formatMoney(supplier.total)}
                </td>
                <td
                  className="px-4 py-3 text-right font-medium tabular-nums"
                  title="Monto mas IVA: lo que se le pago a ese proveedor."
                >
                  {formatMoney(supplier.totalConImpuestos)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-sm">
        <table className="w-full text-sm">
          <thead className="border-b border-neutral-200 bg-neutral-50 text-left text-neutral-500">
            <tr>
              <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">Factura</th>
              <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">Fecha</th>
              <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">Proveedor</th>
              <th className="px-4 py-3 text-right text-[11px] font-semibold uppercase tracking-[0.08em]">
                Conceptos
              </th>
              <th className="px-4 py-3 text-right text-[11px] font-semibold uppercase tracking-[0.08em]">
                Subtotal
              </th>
              <th className="px-4 py-3 text-right text-[11px] font-semibold uppercase tracking-[0.08em]">
                IVA
              </th>
              <th className="px-4 py-3 text-right text-[11px] font-semibold uppercase tracking-[0.08em]">
                A pagar
              </th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={8} className="px-4 py-6 text-center text-neutral-400">
                  Ninguna factura coincide con los filtros.
                </td>
              </tr>
            )}
            {rows.map((row) => (
              <tr key={row.key} className="border-t border-neutral-100 transition-colors hover:bg-neutral-50">
                <td className="px-4 py-3">
                  {/* El folio abre el papel para corregirlo, igual que en Compras. Se entra por
                      el primer concepto: la pantalla arma el papel completo desde cualquiera. */}
                  {row.sinFolio ? (
                    <>
                      <Link
                        href={`/expenses/${row.expenseIds[0]}`}
                        className="text-neutral-400 transition-colors hover:text-brand-600"
                      >
                        Sin factura
                      </Link>
                      <p className="mt-0.5 text-xs text-neutral-500">{row.label}</p>
                    </>
                  ) : (
                    <>
                      <Link
                        href={`/expenses/${row.expenseIds[0]}`}
                        className="font-medium text-neutral-900 transition-colors hover:text-brand-600"
                      >
                        {row.label}
                      </Link>
                      {/* Los conceptos del papel van aqui abajo: es lo que deja reconocer una
                          factura sin tener que ir a buscarla a la lista por concepto. */}
                      <p className="mt-0.5 text-xs text-neutral-500">{row.conceptos.join(" · ")}</p>
                    </>
                  )}
                </td>
                <td className="px-4 py-3 text-neutral-500">{row.dateLabel}</td>
                <td className="px-4 py-3 text-neutral-500">{row.supplierName ?? "-"}</td>
                <td className="px-4 py-3 text-right tabular-nums text-neutral-500">{row.lineCount}</td>
                <td className="px-4 py-3 text-right tabular-nums text-neutral-500">
                  {formatMoney(row.desglose.subtotal)}
                </td>
                <td className="px-4 py-3 text-right tabular-nums text-neutral-500">
                  {formatMoney(row.desglose.iva)}
                </td>
                <td className="px-4 py-3 text-right font-medium tabular-nums">
                  {formatMoney(row.desglose.total)}
                </td>
                <td className="px-4 py-3 text-right">
                  <div className="flex items-center justify-end gap-3">
                    <Link
                      href={`/expenses/${row.expenseIds[0]}`}
                      className="text-sm text-neutral-500 transition-colors hover:text-brand-600"
                    >
                      Abrir
                    </Link>
                    <button
                      type="button"
                      onClick={() => eliminar(row)}
                      disabled={pending}
                      className="text-sm text-neutral-400 transition-colors hover:text-red-600 disabled:opacity-50"
                    >
                      {borrando === row.key ? "Eliminando..." : "Eliminar"}
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
