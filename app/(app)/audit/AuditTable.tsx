"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import type { AuditRow } from "@/lib/audit";
import {
  filterAuditRows,
  sumVarianceAmounts,
  varianceSharePct,
  type VarianceFilter,
} from "@/lib/audit-filters";
import { saveAuditComments } from "./actions";
import { formatMoney } from "@/lib/format";

type SortKey =
  | "category"
  | "type"
  | "name"
  | "transformedIn"
  | "transformedOut"
  | "initial"
  | "purchases"
  | "bonificaciones"
  | "devoluciones"
  | "produced"
  | "requisicionesIn"
  | "requisicionesOut"
  | "waste"
  | "productionConsumed"
  | "sales"
  | "theoretical"
  | "actual"
  | "variance"
  | "varianceAmount"
  | "variancePct"
  | "previousVarianceQty"
  | "comment"
  | "unit";
type SortDir = "asc" | "desc";

/** Las columnas de cantidad se alinean a la derecha: una lista de numeros se lee por ahi. */
const NUMERIC_KEYS = new Set<SortKey>([
  "initial",
  "purchases",
  "produced",
  "requisicionesIn",
  "transformedIn",
  "waste",
  "productionConsumed",
  "requisicionesOut",
  "transformedOut",
  "sales",
  "theoretical",
  "actual",
  "variance",
  "previousVarianceQty",
  "varianceAmount",
  "variancePct",
]);

/**
 * Ancho de cada columna en % del ancho total de la tabla. Deben sumar 100, para que la tabla
 * (table-fixed) siempre quepa en el ancho disponible sin necesitar scroll horizontal.
 *
 * El comentario se lleva 14: es texto, no un numero de tres digitos, y leerlo es la mitad del
 * trabajo de revisar una auditoria. Lo que se le dio salio de las columnas de movimiento, que
 * casi siempre traen un guion.
 */
const COLUMNS: { key: SortKey; label: string; width: number; hint?: string }[] = [
  { key: "category", label: "Categoria", width: 7 },
  { key: "name", label: "Nombre", width: 10 },
  { key: "unit", label: "Unidad", width: 3 },
  { key: "initial", label: "Inicial", width: 4, hint: "Lo que habia en el conteo inicial" },
  { key: "purchases", label: "+ Compras", width: 5, hint: "Lo que entro por compras en el periodo" },
  {
    key: "bonificaciones",
    label: "+ Bonific.",
    width: 4,
    hint: "Lo que el proveedor regalo en el periodo. Suma al teorico igual que una compra, pero no se pago: por eso va en su propia columna y no dentro de Compras",
  },
  {
    key: "devoluciones",
    label: "- Devol.",
    width: 4,
    hint: "Lo que se le devolvio al proveedor con una nota de credito. Sale del inventario y baja lo que se le debe. Los descuentos sin devolucion no cuentan aqui: en esos no vuelve mercancia",
  },
  { key: "produced", label: "+ Produccion", width: 4, hint: "Lo que se produjo de esta subreceta" },
  { key: "requisicionesIn", label: "+ Requis.", width: 4, hint: "Lo que llego por requisicion de otra sucursal" },
  { key: "transformedIn", label: "+ Transform.", width: 4, hint: "Lo que entro por salir de una transformacion" },
  { key: "waste", label: "- Mermas", width: 4, hint: "Mermas, salidas a servicio y pruebas" },
  { key: "productionConsumed", label: "- Produccion", width: 4, hint: "Lo que se consumio al producir otras subrecetas" },
  { key: "requisicionesOut", label: "- Requis.", width: 4, hint: "Lo que se mando por requisicion a otra sucursal" },
  { key: "transformedOut", label: "- Transform.", width: 4, hint: "Lo que se consumio al entrar a una transformacion" },
  { key: "sales", label: "- Ventas", width: 4, hint: "Lo que consumieron los platillos vendidos" },
  { key: "theoretical", label: "= Teorico", width: 6, hint: "Lo que deberia haber: inicial + entradas - salidas" },
  { key: "actual", label: "Real", width: 4, hint: "Lo que se conto en el inventario final" },
  { key: "variance", label: "Variacion", width: 4, hint: "Lo real menos lo teorico" },
  { key: "previousVarianceQty", label: "Var. ant.", width: 4, hint: "Variacion del periodo anterior, contra el conteo previo a este" },
  { key: "varianceAmount", label: "Var. $", width: 5, hint: "La variacion valuada a su costo unitario" },
  { key: "variancePct", label: "Var. %", width: 4, hint: "La variacion contra lo teorico, en porcentaje" },
  { key: "comment", label: "Comentario", width: 12 },
];

function fmt(n: number): string {
  return n.toLocaleString("es-MX", { maximumFractionDigits: 2, minimumFractionDigits: 0 });
}

function fmtMoney(n: number): string {
  const sign = n > 0 ? "+" : n < 0 ? "-" : "";
  return `${sign}${formatMoney(Math.abs(n))}`;
}

/** Ej. "150 ML" -> "150 ML (0.20 Botella)" cuando el producto tiene presentacion fija configurada. */
function presentationSuffix(row: AuditRow, qty: number): string {
  if (!row.presentationUnitQty) return "";
  const count = qty / row.presentationUnitQty;
  return ` (${count.toFixed(2)} ${row.presentationUnitLabel})`;
}

export default function AuditTable({
  rows,
  initialCountId,
  finalCountId,
  salesTotal,
}: {
  rows: AuditRow[];
  initialCountId: string;
  finalCountId: string | null;
  /** Venta neta del periodo. Es el denominador de los dos tableros y no depende del filtro. */
  salesTotal: number;
}) {
  const [sortKey, setSortKey] = useState<SortKey>("category");
  const [sortDir, setSortDir] = useState<SortDir>("asc");
  const [search, setSearch] = useState("");
  const [groupFilter, setGroupFilter] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [typeFilter, setTypeFilter] = useState<"all" | "product" | "subrecipe">("all");
  const [varianceFilter, setVarianceFilter] = useState<VarianceFilter>("all");
  const [onlyDifferences, setOnlyDifferences] = useState(false);
  const [onlyWithComment, setOnlyWithComment] = useState(false);

  const groupOptions = useMemo(() => {
    const names = new Set<string>();
    let hasUngrouped = false;
    for (const row of rows) {
      if (row.costGroupName) names.add(row.costGroupName);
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
      if (groupFilter === "none" && row.costGroupName !== null) continue;
      if (groupFilter !== "all" && groupFilter !== "none" && row.costGroupName !== groupFilter) continue;
      if (row.categoryName) names.add(row.categoryName);
      else hasUncategorized = true;
    }
    return { names: [...names].sort((a, b) => a.localeCompare(b)), hasUncategorized };
  }, [rows, groupFilter]);

  function handleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir("asc");
    }
  }

  function sortValue(row: AuditRow, key: SortKey): string | number | null {
    switch (key) {
      case "category":
        return row.categoryName ? row.categoryName.toLowerCase() : null;
      case "unit":
        return row.unitLabel;
      case "type":
        return row.itemType;
      case "name":
        return row.name.toLowerCase();
      case "initial":
        return row.initialQty;
      case "purchases":
        return row.purchasesQty;
      case "bonificaciones":
        return row.bonificacionesQty;
      case "devoluciones":
        return row.devolucionesQty;
      case "produced":
        return row.producedQty;
      case "requisicionesIn":
        return row.requisicionesInQty;
      case "requisicionesOut":
        return row.requisicionesOutQty;
      case "transformedIn":
        return row.transformedInQty;
      case "transformedOut":
        return row.transformedOutQty;
      case "waste":
        return row.wasteQty;
      case "productionConsumed":
        return row.productionConsumedQty;
      case "sales":
        return row.salesQty;
      case "theoretical":
        return row.theoreticalFinalQty;
      case "actual":
        return row.actualFinalQty;
      case "variance":
        return row.varianceQty;
      case "varianceAmount":
        return row.varianceAmount;
      case "previousVarianceQty":
        return row.previousVarianceQty;
      case "variancePct":
        return row.variancePct;
      case "comment":
        // Sin comentario va al final, igual que cualquier otra celda vacia: ordenar por esta
        // columna es justamente para juntar arriba los renglones que ya tienen explicacion.
        return row.comment ? row.comment.toLowerCase() : null;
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
  }, [rows, sortKey, sortDir]);

  const visibleRows = useMemo(
    () =>
      filterAuditRows(sortedRows, {
        search,
        typeFilter,
        groupFilter,
        categoryFilter,
        varianceFilter,
        onlyDifferences,
        onlyWithComment,
      }),
    [
      sortedRows,
      search,
      groupFilter,
      categoryFilter,
      typeFilter,
      varianceFilter,
      onlyDifferences,
      onlyWithComment,
    ],
  );

  const { totalShortageAmount, totalSurplusAmount } = useMemo(() => sumVarianceAmounts(visibleRows), [visibleRows]);
  // El numerador se mueve con el filtro y el denominador no: filtrar por CARNES responde "cuanto
  // de mi venta se esta yendo en carnes", que es la pregunta. Repartir la venta entre categorias
  // no se puede: se vende por platillo, y un platillo toca varias categorias a la vez.
  const shortagePct = varianceSharePct(totalShortageAmount, salesTotal);
  const surplusPct = varianceSharePct(totalSurplusAmount, salesTotal);

  const hasFilters =
    !!search ||
    groupFilter !== "all" ||
    categoryFilter !== "all" ||
    typeFilter !== "all" ||
    varianceFilter !== "all" ||
    onlyDifferences ||
    onlyWithComment;
  const colCount = COLUMNS.length;

  const boundSaveComments = finalCountId ? saveAuditComments.bind(null, finalCountId) : null;

  const pdfParams = new URLSearchParams({
    initial: initialCountId,
    type: typeFilter,
    group: groupFilter,
    category: categoryFilter,
    variance: varianceFilter,
    onlyDifferences: String(onlyDifferences),
    onlyWithComment: String(onlyWithComment),
  });
  if (finalCountId) pdfParams.set("final", finalCountId);
  if (search.trim()) pdfParams.set("search", search.trim());
  const pdfHref = `/api/export/audit/pdf?${pdfParams.toString()}`;

  const filterBar = (
    <div className="flex flex-wrap items-center gap-3">
      <input
        type="text"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Buscar producto o subreceta..."
        className="w-full max-w-xs rounded-md border border-neutral-200 px-3 py-2 text-sm"
      />
      <select
        value={typeFilter}
        onChange={(e) => setTypeFilter(e.target.value as typeof typeFilter)}
        className="rounded-md border border-neutral-200 px-3 py-2 text-sm"
      >
        <option value="all">Productos y subrecetas</option>
        <option value="product">Solo productos</option>
        <option value="subrecipe">Solo subrecetas</option>
      </select>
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
      <select
        value={varianceFilter}
        onChange={(e) => setVarianceFilter(e.target.value as VarianceFilter)}
        className="rounded-md border border-neutral-200 px-3 py-2 text-sm"
      >
        <option value="all">Con y sin variacion</option>
        <option value="counted">Solo con inventario final</option>
        <option value="with">Solo con variacion</option>
        <option value="without">Sin variaciones</option>
      </select>
      <label className="flex items-center gap-1.5 text-sm text-neutral-600">
        <input
          type="checkbox"
          checked={onlyDifferences}
          onChange={(e) => setOnlyDifferences(e.target.checked)}
          className="h-4 w-4 rounded border-neutral-300"
        />
        Solo con movimiento o variacion
      </label>
      <label className="flex items-center gap-1.5 text-sm text-neutral-600">
        <input
          type="checkbox"
          checked={onlyWithComment}
          onChange={(e) => setOnlyWithComment(e.target.checked)}
          className="h-4 w-4 rounded border-neutral-300"
        />
        Solo con comentario en la variacion
      </label>
      {hasFilters && (
        <button
          type="button"
          onClick={() => {
            setSearch("");
            setGroupFilter("all");
            setCategoryFilter("all");
            setTypeFilter("all");
            setVarianceFilter("all");
            setOnlyDifferences(false);
            setOnlyWithComment(false);
          }}
          className="text-sm text-neutral-500 hover:underline"
        >
          Quitar filtros
        </button>
      )}
      <a
        href={pdfHref}
        className="ml-auto rounded-md border border-neutral-200 bg-white px-3.5 py-2 text-sm font-medium text-neutral-700 shadow-xs transition-colors hover:border-neutral-300 hover:bg-neutral-50"
      >
        Exportar seleccion a PDF
      </a>
    </div>
  );

  const table = (
    <div className="rounded-xl border border-neutral-200 bg-white shadow-sm">
      <table className="w-full table-fixed text-sm">
        <colgroup>
          {COLUMNS.map((col) => (
            <col key={col.key} style={{ width: `${col.width}%` }} />
          ))}
        </colgroup>
        {/* top-16, no top-0: la barra de la app es sticky y mide h-16, asi que con
            top-0 el encabezado de la tabla se metia debajo de ella al bajar y dejaba
            de verse justo cuando mas se necesita. */}
        <thead className="sticky top-16 z-10 bg-neutral-800 text-left text-white">
          <tr>
            {COLUMNS.map((col) => (
              <th
                key={col.key}
                title={col.hint}
                className="overflow-hidden px-2 py-2 align-bottom text-xs font-medium"
              >
                <button
                  type="button"
                  onClick={() => handleSort(col.key)}
                  className={`flex w-full min-w-0 items-end gap-1 hover:text-neutral-200 ${
                    NUMERIC_KEYS.has(col.key) ? "justify-end text-right" : "text-left"
                  }`}
                >
                  {/* wrap-anywhere y no break-words: con una sola palabra larga ("Produccion")
                      break-words no reduce el ancho minimo del texto, asi que el titulo se
                      desbordaba encima de la columna de junto en vez de partirse. */}
                  <span className="min-w-0 leading-tight wrap-anywhere">{col.label}</span>
                  {sortKey === col.key && <span className="shrink-0">{sortDir === "asc" ? "▲" : "▼"}</span>}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr>
              <td colSpan={colCount} className="px-4 py-6 text-center text-neutral-400">
                Todavia no hay productos ni subrecetas activos.
              </td>
            </tr>
          )}
          {rows.length > 0 && visibleRows.length === 0 && (
            <tr>
              <td colSpan={colCount} className="px-4 py-6 text-center text-neutral-400">
                Ningun resultado coincide con los filtros.
              </td>
            </tr>
          )}
          {visibleRows.map((row) => {
            const hasVariance = row.varianceQty !== null;
            const varianceIsSignificant = hasVariance && Math.abs(row.varianceQty as number) > 0.001;
            // Cuadro: se conto y lo contado coincide con el teorico. El renglon entero se pinta
            // de verde para barrer la lista de un vistazo y quedarse solo en lo que no cuadra.
            // Cuenta tambien el que no se movio en el periodo y sigue en cero: la pregunta que
            // responde el color es "¿tengo que revisar este renglon?", y la respuesta ahi es no.
            const cuadra = hasVariance && !varianceIsSignificant;
            const kardexParams = new URLSearchParams({ initial: initialCountId, type: row.itemType });
            if (finalCountId) kardexParams.set("final", finalCountId);
            const kardexHref = `/audit/${row.itemId}?${kardexParams.toString()}`;
            const inputName = `comment:${row.itemType}:${row.itemId}`;
            return (
              <tr
                key={`${row.itemType}-${row.itemId}`}
                className={`border-t border-neutral-100 transition-colors ${
                  cuadra ? "bg-emerald-50 hover:bg-emerald-100" : "hover:bg-neutral-50"
                }`}
              >
                {/* wrap-anywhere, igual que en el encabezado: con table-fixed una palabra que
                    no quepa no se parte sola, se sale de la celda y se encima sobre la
                    columna de junto. Hay categorias de 41 caracteres y palabras de 16
                    ("(Administrativo)"), asi que ninguna anchura razonable las contiene. */}
                <td className="px-2 py-2 wrap-anywhere text-xs text-neutral-500">{row.categoryName ?? "-"}</td>
                <td className="px-2 py-2 wrap-anywhere">
                  <Link href={kardexHref} target="_blank" className="hover:underline" title="Ver kardex de movimientos">
                    {row.name}
                  </Link>
                  {row.itemType === "subrecipe" && (
                    <span className="ml-1.5 rounded bg-blue-100 px-1 py-0.5 text-[10px] font-medium text-blue-800">
                      sub
                    </span>
                  )}
                </td>
                <td className="px-2 py-2 text-neutral-400">{row.unitLabel}</td>
                <td className="px-2 py-2 wrap-anywhere text-right tabular-nums text-neutral-500">
                  {fmt(row.initialQty)}
                </td>
                <td className="px-2 py-2 wrap-anywhere text-right tabular-nums text-emerald-700">
                  {row.purchasesQty !== 0
                    ? `+${fmt(row.purchasesQty)}`
                    : "-"}
                </td>
                <td className="px-2 py-2 wrap-anywhere text-right tabular-nums text-lime-700">
                  {row.bonificacionesQty !== 0 ? `+${fmt(row.bonificacionesQty)}` : "-"}
                </td>
                <td className="px-2 py-2 wrap-anywhere text-right tabular-nums text-rose-700">
                  {row.devolucionesQty !== 0 ? `-${fmt(row.devolucionesQty)}` : "-"}
                </td>
                <td className="px-2 py-2 wrap-anywhere text-right tabular-nums text-emerald-700">
                  {row.producedQty !== 0
                    ? `+${fmt(row.producedQty)}`
                    : "-"}
                </td>
                <td className="px-2 py-2 wrap-anywhere text-right tabular-nums text-emerald-700">
                  {row.requisicionesInQty !== 0
                    ? `+${fmt(row.requisicionesInQty)}`
                    : "-"}
                </td>
                <td className="px-2 py-2 wrap-anywhere text-right tabular-nums text-emerald-700">
                  {row.transformedInQty !== 0
                    ? `+${fmt(row.transformedInQty)}`
                    : "-"}
                </td>
                <td className="px-2 py-2 wrap-anywhere text-right tabular-nums text-red-600">
                  {row.wasteQty !== 0 ? `-${fmt(row.wasteQty)}` : "-"}
                </td>
                <td className="px-2 py-2 wrap-anywhere text-right tabular-nums text-red-600">
                  {row.productionConsumedQty !== 0
                    ? `-${fmt(row.productionConsumedQty)}`
                    : "-"}
                </td>
                <td className="px-2 py-2 wrap-anywhere text-right tabular-nums text-red-600">
                  {row.requisicionesOutQty !== 0
                    ? `-${fmt(row.requisicionesOutQty)}`
                    : "-"}
                </td>
                <td className="px-2 py-2 wrap-anywhere text-right tabular-nums text-red-600">
                  {row.transformedOutQty !== 0
                    ? `-${fmt(row.transformedOutQty)}`
                    : "-"}
                </td>
                <td className="px-2 py-2 wrap-anywhere text-right tabular-nums text-red-600">
                  {row.salesQty !== 0 ? `-${fmt(row.salesQty)}` : "-"}
                </td>
                <td className="px-2 py-2 wrap-anywhere text-right font-medium tabular-nums">
                  {fmt(row.theoreticalFinalQty)}
                </td>
                <td className="px-2 py-2 wrap-anywhere text-right tabular-nums text-neutral-500">
                  {row.actualFinalQty !== null
                    ? `${fmt(row.actualFinalQty)}`
                    : "-"}
                </td>
                <td
                  className={`px-2 py-2 wrap-anywhere text-right font-medium tabular-nums ${
                    !hasVariance
                      ? "text-neutral-300"
                      : !varianceIsSignificant
                        ? "text-emerald-700"
                        : (row.varianceQty as number) < 0
                          ? "text-red-600"
                          : "text-emerald-700"
                  }`}
                >
                  {row.varianceQty !== null
                    ? `${row.varianceQty > 0 ? "+" : ""}${fmt(row.varianceQty)}`
                    : "-"}
                </td>
                <td
                  className={`px-2 py-2 wrap-anywhere text-right tabular-nums ${
                    row.previousVarianceQty === null
                      ? "text-neutral-300"
                      : Math.abs(row.previousVarianceQty) <= 0.001
                        ? "text-neutral-400"
                        : row.previousVarianceQty < 0
                          ? "text-red-600"
                          : "text-emerald-700"
                  }`}
                  title="Variacion del periodo anterior (con el mismo conteo, pero comparado contra el conteo previo a este)"
                >
                  {row.previousVarianceQty !== null
                    ? `${row.previousVarianceQty > 0 ? "+" : ""}${fmt(row.previousVarianceQty)}`
                    : "-"}
                </td>
                <td
                  className={`px-2 py-2 wrap-anywhere text-right font-medium tabular-nums ${
                    row.varianceAmount === null
                      ? "text-neutral-300"
                      : !varianceIsSignificant
                        ? "text-emerald-700"
                        : row.varianceAmount < 0
                          ? "text-red-600"
                          : "text-emerald-700"
                  }`}
                >
                  {row.varianceAmount !== null ? fmtMoney(row.varianceAmount) : "-"}
                </td>
                <td
                  className={`px-2 py-2 wrap-anywhere text-right tabular-nums ${
                    row.variancePct === null
                      ? "text-neutral-300"
                      : !varianceIsSignificant
                        ? "text-emerald-700"
                        : row.variancePct < 0
                          ? "text-red-600"
                          : "text-emerald-700"
                  }`}
                >
                  {row.variancePct !== null ? `${row.variancePct > 0 ? "+" : ""}${row.variancePct.toFixed(1)}%` : "-"}
                </td>
                <td className="px-2 py-2">
                  {finalCountId ? (
                    <input
                      name={inputName}
                      defaultValue={row.comment ?? ""}
                      // El comentario casi siempre es mas largo que la celda. El title lo
                      // muestra completo al pasar el cursor, y se actualiza mientras se
                      // escribe para que el globo nunca diga algo distinto a lo que hay.
                      title={row.comment ?? ""}
                      onChange={(e) => {
                        e.currentTarget.title = e.currentTarget.value;
                      }}
                      placeholder="Explica la variacion..."
                      className={`w-full min-w-0 rounded-md border px-2 py-1 text-sm ${
                        row.comment
                          ? "border-neutral-300 bg-white font-medium text-neutral-900"
                          : "border-neutral-200"
                      }`}
                    />
                  ) : (
                    <span className="text-xs text-neutral-300">Sin conteo final</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  if (!boundSaveComments) {
    return (
      <div className="space-y-3">
        {filterBar}
        {table}
      </div>
    );
  }

  const cards = (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <div className="rounded-xl border border-neutral-200 bg-white shadow-sm p-5">
        <p className="text-sm text-neutral-500">
          Monto total de faltantes{hasFilters ? " (filtrado)" : ""}
        </p>
        <p className="mt-1 text-2xl font-semibold text-red-600">-{formatMoney(totalShortageAmount)}</p>
        <p className="mt-1 text-sm font-medium text-neutral-700">
          {shortagePct !== null ? `${shortagePct.toFixed(2)}% de la venta` : "Sin venta en el periodo"}
        </p>
      </div>
      <div className="rounded-xl border border-neutral-200 bg-white shadow-sm p-5">
        <p className="text-sm text-neutral-500">
          Monto total de sobrantes{hasFilters ? " (filtrado)" : ""}
        </p>
        <p className="mt-1 text-2xl font-semibold text-emerald-700">+{formatMoney(totalSurplusAmount)}</p>
        <p className="mt-1 text-sm font-medium text-neutral-700">
          {surplusPct !== null ? `${surplusPct.toFixed(2)}% de la venta` : "Sin venta en el periodo"}
        </p>
      </div>
    </div>
  );

  // El denominador se escribe una vez, debajo de las dos tarjetas: un porcentaje sin su base es
  // justo el tipo de numero que no se puede cuadrar contra nada.
  const salesBasis = (
    <p className="text-xs text-neutral-400">
      {salesTotal > 0
        ? `Sobre la venta del periodo: ${formatMoney(salesTotal)} sin IVA. El porcentaje se calcula sobre lo que esta filtrado en la tabla; la venta no se filtra, porque se vende por platillo y un platillo toca varias categorias.`
        : "No hay ventas capturadas en este periodo, asi que la variacion no se puede leer como porcentaje de la venta."}
    </p>
  );

  return (
    <form action={boundSaveComments} className="space-y-3">
      {cards}
      {salesBasis}
      {filterBar}
      {table}
      <button
        type="submit"
        className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-neutral-800"
      >
        Guardar comentarios
      </button>
    </form>
  );
}
