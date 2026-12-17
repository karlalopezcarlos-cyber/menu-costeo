"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { autoSaveInventoryCount, saveInventoryCount, type InventoryCaptureEntry } from "./actions";
import PresentationQuantityInput, {
  type PresentationOption,
} from "../../_components/PresentationQuantityInput";
import type { UnitValue } from "@/lib/units";
import { formatMoney } from "@/lib/format";
import { blockEnterSubmit } from "@/lib/ui/block-enter-submit";

export type CostBasis = "net" | "gross";

export type CaptureRow = {
  key: string;
  type: "Producto" | "Subreceta";
  id: string;
  name: string;
  categoryName: string | null;
  /**
   * El grupo de costo de su categoria: Alimentos, Bebidas, Suministros. Cada negocio define
   * los suyos, asi que no se puede clavar una lista aqui; sale de los renglones.
   */
  groupName: string | null;
  baseUnit: UnitValue;
  unitLabel: string;
  yieldPercentage: number;
  netUnitCost: number;
  grossUnitCost: number;
  initialCostBasis: CostBasis;
  initialQuantity: number;
  presentations: PresentationOption[];
};

type SortKey = "category" | "type" | "name" | "unitCost" | "quantity" | "total";
type SortDir = "asc" | "desc";

const COLUMNS: { key: SortKey; label: string }[] = [
  { key: "category", label: "Categoria" },
  { key: "name", label: "Nombre" },
  { key: "type", label: "Tipo" },
  { key: "unitCost", label: "Costo unitario" },
  { key: "quantity", label: "Cantidad" },
  { key: "total", label: "Total" },
];

export default function InventoryCaptureTable({
  countId,
  rows,
}: {
  countId: string;
  rows: CaptureRow[];
}) {
  const [sortKey, setSortKey] = useState<SortKey>("category");
  const [sortDir, setSortDir] = useState<SortDir>("asc");
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [groupFilter, setGroupFilter] = useState("all");
  const [quantities, setQuantities] = useState<Record<string, string>>(() =>
    Object.fromEntries(rows.map((r) => [r.key, r.initialQuantity ? String(r.initialQuantity) : ""])),
  );
  const [costBasis, setCostBasis] = useState<Record<string, CostBasis>>(() =>
    Object.fromEntries(rows.map((r) => [r.key, r.initialCostBasis])),
  );

  function serializar(entry: InventoryCaptureEntry): string {
    return `${entry.quantity.trim()}|${entry.costBasis ?? ""}`;
  }

  function buildEntries(qtys: Record<string, string>, basis: Record<string, CostBasis>): InventoryCaptureEntry[] {
    return rows.map((row) => ({
      type: row.type === "Producto" ? "product" : "subrecipe",
      id: row.id,
      quantity: qtys[row.key] ?? "",
      costBasis: basis[row.key],
    }));
  }

  const [autoSaveStatus, setAutoSaveStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [autoSaveError, setAutoSaveError] = useState<string | null>(null);
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null);
  /** Lo que ya quedo guardado en el servidor, por renglon. Contra esto se saca lo pendiente. */
  const guardadoRef = useRef<Map<string, string>>(
    new Map(buildEntries(quantities, costBasis).map((e) => [`${e.type}:${e.id}`, serializar(e)])),
  );
  const enVueloRef = useRef(false);
  const erroresSeguidosRef = useRef(0);
  const [intento, setIntento] = useState(0);

  useEffect(() => {
    // Solo viaja lo que cambio desde el ultimo guardado, no el conteo completo. Antes se mandaban
    // los cientos de renglones en cada vuelta, y el autoguardado se iba haciendo mas pesado
    // conforme avanzaba la captura hasta que tronaba.
    const pendientes = buildEntries(quantities, costBasis).filter(
      (e) => guardadoRef.current.get(`${e.type}:${e.id}`) !== serializar(e),
    );
    if (pendientes.length === 0 || enVueloRef.current) return;
    if (erroresSeguidosRef.current >= 3) return; // ya no se insiste solo: queda el boton de Guardar

    const timer = setTimeout(async () => {
      enVueloRef.current = true;
      setAutoSaveStatus("saving");
      try {
        const result = await autoSaveInventoryCount(countId, pendientes);
        if ("error" in result) {
          erroresSeguidosRef.current += 1;
          setAutoSaveError(result.error);
          setAutoSaveStatus("error");
        } else {
          for (const entry of pendientes) {
            guardadoRef.current.set(`${entry.type}:${entry.id}`, serializar(entry));
          }
          erroresSeguidosRef.current = 0;
          setAutoSaveError(null);
          setAutoSaveStatus("saved");
          setLastSavedAt(new Date(result.savedAt));
        }
      } catch (error) {
        erroresSeguidosRef.current += 1;
        setAutoSaveError(error instanceof Error ? error.message : "Se corto la conexion.");
        setAutoSaveStatus("error");
      } finally {
        enVueloRef.current = false;
        // Lo que se haya capturado mientras se guardaba sale en la siguiente vuelta.
        setIntento((n) => n + 1);
      }
    }, 2000);

    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quantities, costBasis, countId, intento]);

  const groupOptions = useMemo(() => {
    const names = new Set<string>();
    let hasUngrouped = false;
    for (const row of rows) {
      if (row.groupName) names.add(row.groupName);
      else hasUngrouped = true;
    }
    return { names: [...names].sort((a, b) => a.localeCompare(b)), hasUngrouped };
  }, [rows]);

  // Las categorias que se ofrecen siguen al grupo elegido: con "Bebidas" puesto, ver en la
  // lista categorias de cocina es ofrecer combinaciones que no devuelven nada.
  const categoryOptions = useMemo(() => {
    const names = new Set<string>();
    let hasUncategorized = false;
    for (const row of rows) {
      if (groupFilter === "none" && row.groupName !== null) continue;
      if (groupFilter !== "all" && groupFilter !== "none" && row.groupName !== groupFilter) continue;
      if (row.categoryName) names.add(row.categoryName);
      else hasUncategorized = true;
    }
    return { names: [...names].sort((a, b) => a.localeCompare(b)), hasUncategorized };
  }, [rows, groupFilter]);

  function matchesFilter(row: CaptureRow): boolean {
    const q = search.trim().toLowerCase();
    if (q && !row.name.toLowerCase().includes(q)) return false;
    if (groupFilter === "none" && row.groupName !== null) return false;
    if (groupFilter !== "all" && groupFilter !== "none" && row.groupName !== groupFilter) {
      return false;
    }
    if (categoryFilter === "none" && row.categoryName !== null) return false;
    if (categoryFilter !== "all" && categoryFilter !== "none" && row.categoryName !== categoryFilter) {
      return false;
    }
    return true;
  }

  function handleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir("asc");
    }
  }

  function handleQuantityKeyDown(e: React.KeyboardEvent<HTMLTableCellElement>) {
    if (e.key !== "Enter") return;
    e.preventDefault();
    let row = (e.target as HTMLElement).closest("tr");
    while (row) {
      row = row.nextElementSibling as HTMLTableRowElement | null;
      if (row && !row.classList.contains("hidden")) {
        const nextInput = row.querySelector('input[type="number"]') as HTMLInputElement | null;
        if (nextInput) {
          nextInput.focus();
          nextInput.select();
        }
        break;
      }
    }
  }

  function quantityOf(row: CaptureRow): number {
    const raw = quantities[row.key];
    const n = Number(raw);
    return raw && !Number.isNaN(n) ? n : 0;
  }

  function unitCostOf(row: CaptureRow): number {
    return costBasis[row.key] === "gross" ? row.grossUnitCost : row.netUnitCost;
  }

  function sortValue(row: CaptureRow, key: SortKey): string | number | null {
    switch (key) {
      case "category":
        return row.categoryName ? row.categoryName.toLowerCase() : null;
      case "type":
        return row.type;
      case "name":
        return row.name.toLowerCase();
      case "unitCost":
        return unitCostOf(row);
      case "quantity":
        return quantityOf(row);
      case "total":
        return quantityOf(row) * unitCostOf(row);
    }
  }

  const sortedRows = useMemo(() => {
    const dirMultiplier = sortDir === "asc" ? 1 : -1;
    return [...rows].sort((a, b) => {
      const va = sortValue(a, sortKey);
      const vb = sortValue(b, sortKey);
      if (va === null && vb === null) return 0;
      if (va === null) return 1;
      if (vb === null) return -1;
      if (typeof va === "string" && typeof vb === "string") {
        return va.localeCompare(vb) * dirMultiplier;
      }
      return ((va as number) - (vb as number)) * dirMultiplier;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, sortKey, sortDir, quantities, costBasis]);

  const grandTotal = useMemo(
    () => rows.reduce((sum, row) => sum + quantityOf(row) * unitCostOf(row), 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, quantities, costBasis],
  );

  const boundSave = saveInventoryCount.bind(null, countId);
  const visibleRows = sortedRows.filter(matchesFilter);
  const visibleCount = visibleRows.length;
  const hayFiltro = Boolean(search.trim()) || categoryFilter !== "all" || groupFilter !== "all";
  // Cuanto vale lo que se esta viendo. La razon de filtrar por Alimentos en una pantalla que
  // valua es saber cuanto son los alimentos; sin esto el filtro solo sirve para teclear menos.
  // El numero grande no se toca: ese es el conteo completo, que es lo que se guarda.
  const filteredTotal = useMemo(
    () => visibleRows.reduce((sum, row) => sum + quantityOf(row) * unitCostOf(row), 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [visibleRows, quantities, costBasis],
  );

  return (
    <form action={boundSave} onKeyDown={blockEnterSubmit} className="space-y-3">
      <div className="flex items-center justify-between rounded-xl border border-neutral-200 bg-white shadow-sm p-4">
        <div>
          <p className="text-sm text-neutral-500">Valor de inventario</p>
          <p className="text-2xl font-semibold tracking-tight text-neutral-900">{formatMoney(grandTotal)}</p>
          {hayFiltro && (
            <p className="mt-0.5 text-xs text-neutral-500">
              De lo filtrado: <span className="font-medium text-neutral-700">{formatMoney(filteredTotal)}</span>{" "}
              en {visibleCount} {visibleCount === 1 ? "renglon" : "renglones"}
            </p>
          )}
        </div>
        <div className="flex items-center gap-3">
          {autoSaveStatus === "saving" && (
            <span className="text-xs text-neutral-400">Guardando automaticamente...</span>
          )}
          {autoSaveStatus === "saved" && lastSavedAt && (
            <span className="text-xs text-emerald-600">
              Autoguardado{" "}
              {lastSavedAt.toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit" })}
            </span>
          )}
          {autoSaveStatus === "error" && (
            <span className="max-w-xs text-right text-xs text-red-600" title={autoSaveError ?? undefined}>
              No se pudo autoguardar
              {autoSaveError ? `: ${autoSaveError}` : ""}. Lo capturado no se pierde: dale a
              &quot;Guardar conteo&quot;.
            </span>
          )}
          <button
            type="submit"
            className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-neutral-800"
          >
            Guardar conteo
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar por nombre..."
          className="w-full max-w-xs rounded-md border border-neutral-200 px-3 py-2 text-sm"
        />
        <select
          value={groupFilter}
          onChange={(e) => {
            setGroupFilter(e.target.value);
            // La categoria elegida puede no existir dentro del grupo nuevo, y dejarla puesta
            // deja la tabla vacia sin que se vea por que.
            setCategoryFilter("all");
          }}
          className="rounded-md border border-neutral-200 px-3 py-2 text-sm"
        >
          <option value="all">Todos los grupos</option>
          {groupOptions.names.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
          {groupOptions.hasUngrouped && <option value="none">Sin grupo</option>}
        </select>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="rounded-md border border-neutral-200 px-3 py-2 text-sm"
        >
          <option value="all">Todas las categorias</option>
          {categoryOptions.names.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
          {categoryOptions.hasUncategorized && <option value="none">Sin categoria</option>}
        </select>
        {(search || categoryFilter !== "all" || groupFilter !== "all") && (
          <button
            type="button"
            onClick={() => {
              setSearch("");
              setCategoryFilter("all");
              setGroupFilter("all");
            }}
            className="text-sm text-neutral-500 hover:underline"
          >
            Quitar filtros
          </button>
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
            </tr>
          </thead>
          <tbody>
            {sortedRows.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-center text-neutral-400">
                  Todavia no hay productos ni subrecetas activos.
                </td>
              </tr>
            )}
            {sortedRows.length > 0 && visibleCount === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-center text-neutral-400">
                  Ningun producto coincide con los filtros.
                </td>
              </tr>
            )}
            {sortedRows.map((row) => {
              const qty = quantityOf(row);
              const basis = costBasis[row.key];
              const effectiveCost = unitCostOf(row);
              const hasYield = row.yieldPercentage !== 100;
              const inputName = row.type === "Producto" ? "product" : "subrecipe";
              const visible = matchesFilter(row);
              return (
                <tr
                  key={row.key}
                  className={visible ? "border-t border-neutral-100" : "hidden"}
                >
                  <td className="px-4 py-3 text-neutral-500">{row.categoryName ?? "-"}</td>
                  <td className="px-4 py-3">{row.name}</td>
                  <td className="px-4 py-3">
                    <span
                      className={`rounded px-2 py-0.5 text-xs font-medium ${
                        row.type === "Producto" ? "bg-neutral-100 text-neutral-600" : "bg-blue-100 text-blue-800"
                      }`}
                    >
                      {row.type}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <input type="hidden" name={`basis:${inputName}:${row.id}`} value={basis} />
                    {effectiveCost === 0 ? (
                      <span className="text-amber-500" title="Sin costo capturado todavia.">
                        $0.0000 ⚠
                      </span>
                    ) : (
                      <span>{formatMoney(effectiveCost, 4)}</span>
                    )}
                    {hasYield && (
                      <select
                        value={basis}
                        onChange={(e) =>
                          setCostBasis((prev) => ({ ...prev, [row.key]: e.target.value as CostBasis }))
                        }
                        title={`Rendimiento configurado: ${row.yieldPercentage}%`}
                        className="ml-2 rounded border border-neutral-200 px-1 py-0.5 text-xs text-neutral-600"
                      >
                        <option value="net">Con rendimiento</option>
                        <option value="gross">De compra</option>
                      </select>
                    )}
                  </td>
                  <td className="px-4 py-3" onKeyDown={handleQuantityKeyDown}>
                    <input
                      type="hidden"
                      name={`qty:${inputName}:${row.id}`}
                      value={quantities[row.key] ?? ""}
                    />
                    <PresentationQuantityInput
                      baseUnit={row.baseUnit}
                      unitLabel={row.unitLabel}
                      presentations={row.presentations}
                      value={quantities[row.key] ?? ""}
                      onChange={(qty) => setQuantities((prev) => ({ ...prev, [row.key]: qty }))}
                    />
                  </td>
                  <td className="px-4 py-3 text-base font-bold text-neutral-900">
                    {formatMoney(qty * effectiveCost)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </form>
  );
}
