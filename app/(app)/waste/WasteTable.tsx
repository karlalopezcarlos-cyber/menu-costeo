"use client";

import { useMemo, useState } from "react";
import {
  filterWasteRows,
  WASTE_CONCEPTS,
  WASTE_CONCEPT_LABELS,
  type WasteConceptValue,
  sortWasteRows,
  type WasteRow,
  type WasteSortKey,
  type SortDir,
} from "./waste-rows";
import { formatMoney } from "@/lib/format";
import { deleteWasteEntry } from "./actions";
import { useAvisoDeError } from "../_components/AvisoDeError";

export type { WasteRow };

const COLUMNS: { key: WasteSortKey; label: string }[] = [
  { key: "date", label: "Fecha" },
  { key: "product", label: "Producto / Subreceta / PLU" },
  { key: "type", label: "Tipo" },
  { key: "concept", label: "Concepto" },
  { key: "category", label: "Categoria" },
  { key: "quantity", label: "Cantidad" },
];

export default function WasteTable({
  rows,
  categoryNames,
}: {
  rows: WasteRow[];
  categoryNames: string[];
}) {
  const { avisar, aviso } = useAvisoDeError();
  const [sortKey, setSortKey] = useState<WasteSortKey>("date");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [conceptFilter, setConceptFilter] = useState("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  const hasUncategorized = useMemo(() => rows.some((r) => r.categoryName === null), [rows]);

  function handleSort(key: WasteSortKey) {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir("asc");
    }
  }

  const filteredRows = useMemo(
    () => filterWasteRows(rows, { search, categoryFilter, dateFrom, dateTo, conceptFilter }),
    [rows, search, categoryFilter, dateFrom, dateTo, conceptFilter],
  );

  const sortedRows = useMemo(
    () => sortWasteRows(filteredRows, sortKey, sortDir),
    [filteredRows, sortKey, sortDir],
  );

  const totalCost = useMemo(() => filteredRows.reduce((sum, row) => sum + row.cost, 0), [filteredRows]);

  const hasFilters =
    !!search || categoryFilter !== "all" || conceptFilter !== "all" || !!dateFrom || !!dateTo;

  // El total por concepto es la razon de separarlos: lo que se tira no se lee igual que lo que
  // se regalo ni que lo que se gasto probando.
  const porConcepto = useMemo(() => {
    const acumulado = new Map<WasteConceptValue, number>();
    for (const row of filteredRows) {
      acumulado.set(row.concept, (acumulado.get(row.concept) ?? 0) + row.cost);
    }
    return WASTE_CONCEPTS.map((concept) => ({
      concept,
      label: WASTE_CONCEPT_LABELS[concept],
      total: acumulado.get(concept) ?? 0,
    })).filter((c) => c.total > 0);
  }, [filteredRows]);

  return (
    <div className="space-y-3">
      {aviso}
      <div className="flex flex-wrap items-end gap-3">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar producto, subreceta o PLU..."
          className="w-full max-w-xs rounded-md border border-neutral-200 px-3 py-2 text-sm"
        />
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="rounded-md border border-neutral-200 px-3 py-2 text-sm"
        >
          <option value="all">Todas las categorias</option>
          {categoryNames.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
          {hasUncategorized && <option value="none">Sin categoria</option>}
        </select>
        <select
          value={conceptFilter}
          onChange={(e) => setConceptFilter(e.target.value)}
          className="rounded-md border border-neutral-200 px-3 py-2 text-sm"
        >
          <option value="all">Todos los conceptos</option>
          {WASTE_CONCEPTS.map((concept) => (
            <option key={concept} value={concept}>
              {WASTE_CONCEPT_LABELS[concept]}
            </option>
          ))}
        </select>
        <div className="space-y-1">
          <label htmlFor="dateFrom" className="text-xs font-medium text-neutral-500">
            Desde
          </label>
          <input
            id="dateFrom"
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="rounded-md border border-neutral-200 px-3 py-2 text-sm"
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="dateTo" className="text-xs font-medium text-neutral-500">
            Hasta
          </label>
          <input
            id="dateTo"
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="rounded-md border border-neutral-200 px-3 py-2 text-sm"
          />
        </div>
        {hasFilters && (
          <button
            type="button"
            onClick={() => {
              setSearch("");
              setCategoryFilter("all");
              setConceptFilter("all");
              setDateFrom("");
              setDateTo("");
            }}
            className="text-sm text-neutral-500 hover:underline"
          >
            Quitar filtros
          </button>
        )}
      </div>

      <div className="rounded-xl border border-neutral-200 bg-white shadow-sm p-4">
        <div className="flex items-center justify-between">
          <p className="text-sm text-neutral-500">Costo total de salidas (filtro actual)</p>
          <p className="text-xl font-semibold text-neutral-900">{formatMoney(totalCost)}</p>
        </div>
        {porConcepto.length > 1 && (
          <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 border-t border-neutral-100 pt-3">
            {porConcepto.map((c) => (
              <div key={c.concept}>
                <p className="text-xs font-medium text-neutral-500">{c.label}</p>
                <p className="text-sm font-semibold tabular-nums text-neutral-900">
                  {formatMoney(c.total)}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-sm">
        <table className="w-full text-sm">
          <thead className="border-b border-neutral-200 bg-neutral-50 text-left text-neutral-500">
            <tr>
              {COLUMNS.map((col) => (
                <th key={col.key} className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">
                  <button
                    type="button"
                    onClick={() => handleSort(col.key)}
                    className="flex items-center gap-1 hover:text-neutral-900"
                  >
                    {col.label}
                    {sortKey === col.key && <span>{sortDir === "asc" ? "▲" : "▼"}</span>}
                  </button>
                </th>
              ))}
              <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">Unidad</th>
              <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">
                <button
                  type="button"
                  onClick={() => handleSort("cost")}
                  className="flex items-center gap-1 hover:text-neutral-900"
                >
                  Costo
                  {sortKey === "cost" && <span>{sortDir === "asc" ? "▲" : "▼"}</span>}
                </button>
              </th>
              <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">Comentario</th>
              <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]"></th>
            </tr>
          </thead>
          <tbody>
            {sortedRows.length === 0 && (
              <tr>
                <td colSpan={10} className="px-4 py-6 text-center text-neutral-400">
                  {rows.length === 0
                    ? "Todavia no hay salidas registradas."
                    : "Ninguna salida coincide con los filtros."}
                </td>
              </tr>
            )}
            {sortedRows.map((row) => (
              <tr key={row.id} className="border-t border-neutral-100 transition-colors hover:bg-neutral-50">
                <td className="px-4 py-3 text-neutral-500">{row.dateLabel}</td>
                <td className="px-4 py-3">{row.itemName}</td>
                <td className="px-4 py-3">
                  <span
                    className={`rounded px-2 py-0.5 text-xs font-medium ${
                      row.itemType === "plu"
                        ? "bg-blue-100 text-blue-800"
                        : row.itemType === "subrecipe"
                          ? "bg-neutral-100 text-neutral-600"
                          : "bg-amber-50 text-amber-700"
                    }`}
                  >
                    {row.itemTypeLabel}
                  </span>
                </td>
                <td className="px-4 py-3">
                  <span
                    className={`rounded px-1.5 py-0.5 text-xs font-medium ${
                      row.concept === "MERMA"
                        ? "bg-red-50 text-red-700"
                        : row.concept === "SERVICIO"
                          ? "bg-blue-50 text-blue-700"
                          : row.concept === "PERSONAL"
                            ? "bg-amber-50 text-amber-700"
                            : "bg-neutral-100 text-neutral-600"
                    }`}
                  >
                    {WASTE_CONCEPT_LABELS[row.concept]}
                  </span>
                </td>
                <td className="px-4 py-3 text-neutral-500">{row.categoryName ?? "-"}</td>
                <td className="px-4 py-3 text-neutral-500">{row.quantityLabel}</td>
                <td className="px-4 py-3 text-neutral-500">{row.unitLabel}</td>
                <td className="px-4 py-3">
                  {formatMoney(row.cost)}
                  {row.costBasisLabel && (
                    <span className="ml-1 text-xs text-amber-600">({row.costBasisLabel})</span>
                  )}
                </td>
                <td className="px-4 py-3 text-neutral-500">{row.comment ?? "-"}</td>
                <td className="px-4 py-3 text-right">
                  <button
                    type="button"
                    onClick={() => {
                      if (confirm("¿Eliminar esta merma? Esta accion no se puede deshacer.")) {
                        void deleteWasteEntry(row.id).then((r) => {
                          if (r?.error) avisar(r.error);
                        });
                      }
                    }}
                    className="text-neutral-400 hover:text-red-600"
                  >
                    Eliminar
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
