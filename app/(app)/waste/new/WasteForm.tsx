"use client";

import {
  WASTE_CONCEPTS,
  WASTE_CONCEPT_LABELS,
  WASTE_CONCEPT_HELP,
  type WasteConceptValue,
} from "../waste-rows";

import { useActionState, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { convertQty, removeYieldFactor, UNITS, UNIT_LABELS, UNIT_META, type UnitValue } from "@/lib/units";
import { createWasteEntries } from "../actions";
import SearchableSelect from "../../_components/SearchableSelect";
import SelectorDeAlmacen from "../../_components/SelectorDeAlmacen";
import type { AlmacenParaCapturar } from "@/lib/almacenes/captura";
import { formatMoney } from "@/lib/format";
import { blockEnterSubmit } from "@/lib/ui/block-enter-submit";

type CostBasis = "net" | "gross";
type ItemType = "product" | "subrecipe";

type ProductOption = {
  id: string;
  name: string;
  baseUnit: UnitValue;
  currentUnitCost: string;
  yieldPercentage: string;
};

type SubRecipeOption = {
  id: string;
  name: string;
  yieldUnit: UnitValue;
  isMenuItem: boolean;
  unitCost: number;
};

type Row = {
  key: string;
  itemType: ItemType;
  productId: string;
  subRecipeId: string;
  quantity: string;
  unit: UnitValue;
  comment: string;
  costBasis: CostBasis;
};

// La columna del producto se lleva el espacio que sobra: es la unica que trae nombres largos.
// El costo de la merma es un monto corto y no necesitaba casi dos fracciones.
const GRID_COLS = "grid-cols-[1.5rem_6.5rem_minmax(0,3.2fr)_5.5rem_6rem_minmax(0,1.6fr)_8rem_1.5rem]";

function emptyRow(key: string): Row {
  return {
    key,
    itemType: "product",
    productId: "",
    subRecipeId: "",
    quantity: "",
    unit: "ML",
    comment: "",
    costBasis: "net",
  };
}

const initialState: { error?: string } = {};

export default function WasteForm({
  products,
  subRecipes,
  almacenes,
}: {
  products: ProductOption[];
  subRecipes: SubRecipeOption[];
  almacenes: AlmacenParaCapturar[];
}) {
  const [state, formAction, pending] = useActionState(createWasteEntries, initialState);
  const [rows, setRows] = useState<Row[]>(() => [emptyRow("row-0")]);
  const [concept, setConcept] = useState<WasteConceptValue>("MERMA");
  const nextKeyRef = useRef(1);

  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const subRecipeById = useMemo(() => new Map(subRecipes.map((r) => [r.id, r])), [subRecipes]);

  function updateRow(key: string, patch: Partial<Row>) {
    setRows((prev) => prev.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  }

  function setRowType(key: string, itemType: ItemType) {
    updateRow(key, { itemType, productId: "", subRecipeId: "", unit: "ML" });
  }

  function handleProductChange(key: string, productId: string) {
    const product = productById.get(productId);
    updateRow(key, { productId, unit: product?.baseUnit ?? "ML" });
  }

  function handleSubRecipeChange(key: string, subRecipeId: string) {
    const subRecipe = subRecipeById.get(subRecipeId);
    updateRow(key, { subRecipeId, unit: subRecipe?.yieldUnit ?? "ML" });
  }

  function addRow() {
    setRows((prev) => [...prev, emptyRow(`row-${nextKeyRef.current++}`)]);
  }

  function removeRow(key: string) {
    setRows((prev) => (prev.length > 1 ? prev.filter((row) => row.key !== key) : prev));
  }

  function unitCostOf(row: Row): number | null {
    if (row.itemType === "subrecipe") return subRecipeById.get(row.subRecipeId)?.unitCost ?? null;
    const product = productById.get(row.productId);
    if (!product) return null;
    const netUnitCost = Number(product.currentUnitCost);
    const yieldPercentage = Number(product.yieldPercentage);
    if (row.costBasis === "gross" && yieldPercentage !== 100) {
      return removeYieldFactor(netUnitCost, yieldPercentage).toNumber();
    }
    return netUnitCost;
  }

  function isIncompatible(row: Row): boolean {
    if (row.itemType === "subrecipe") return false;
    const product = productById.get(row.productId);
    if (!product) return false;
    return UNIT_META[row.unit].type !== UNIT_META[product.baseUnit].type;
  }

  function rowCost(row: Row): number | null {
    const qty = Number(row.quantity);
    if (!qty || qty <= 0) return null;
    const unitCost = unitCostOf(row);
    if (unitCost === null || isIncompatible(row)) return null;
    if (row.itemType === "subrecipe") return qty * unitCost;
    const product = productById.get(row.productId);
    if (!product) return null;
    try {
      const qtyInBase = convertQty(qty, row.unit, product.baseUnit);
      return qtyInBase.toNumber() * unitCost;
    } catch {
      return null;
    }
  }

  const grandTotal = useMemo(
    () => rows.reduce((sum, row) => sum + (rowCost(row) ?? 0), 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, products, subRecipes],
  );

  const rowsPayload = useMemo(
    () =>
      JSON.stringify(
        rows.map((row) => ({
          itemType: row.itemType,
          productId: row.itemType === "product" ? row.productId : undefined,
          subRecipeId: row.itemType === "subrecipe" ? row.subRecipeId : undefined,
          quantity: row.quantity,
          unit: row.unit,
          comment: row.comment,
          costBasis: row.costBasis,
        })),
      ),
    [rows],
  );

  return (
    <form action={formAction} onKeyDown={blockEnterSubmit} className="space-y-4">
      <input type="hidden" name="rows" value={rowsPayload} />

      <div className="rounded-xl border border-neutral-200 bg-white shadow-sm p-5">
        <div className="flex flex-wrap gap-4">
          <div className="w-44 space-y-1">
            <label htmlFor="wasteDate" className="text-sm font-medium text-neutral-700">
              Fecha
            </label>
            <input
              id="wasteDate"
              name="wasteDate"
              type="date"
              required
              defaultValue={new Date().toISOString().slice(0, 10)}
              className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
            />
          </div>
          <SelectorDeAlmacen almacenes={almacenes} className="w-44" />
          <div className="min-w-64 flex-1 space-y-1">
            <label htmlFor="concept" className="text-sm font-medium text-neutral-700">
              Concepto
            </label>
            <select
              id="concept"
              name="concept"
              value={concept}
              onChange={(e) => setConcept(e.target.value as WasteConceptValue)}
              className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
            >
              {WASTE_CONCEPTS.map((c) => (
                <option key={c} value={c}>
                  {WASTE_CONCEPT_LABELS[c]}
                </option>
              ))}
            </select>
            <p className="text-xs text-neutral-500">
              {WASTE_CONCEPT_HELP[concept]}. Las tres se costean y descuentan del inventario
              igual; el concepto es para saber despues a donde se fue ese dinero.
            </p>
          </div>
        </div>
      </div>

      <div className="rounded-xl border border-neutral-200 bg-white shadow-sm p-5">
        <div className="space-y-2">
          <div className={`grid ${GRID_COLS} gap-2 px-1 text-xs font-medium text-neutral-500`}>
            <span></span>
            <span>Tipo</span>
            <span>Producto / Subreceta / PLU</span>
            <span>Cantidad</span>
            <span>Unidad</span>
            <span>Comentario</span>
            <span>Costo de la merma</span>
            <span></span>
          </div>

          {rows.map((row, index) => {
            const product = productById.get(row.productId);
            const subRecipe = subRecipeById.get(row.subRecipeId);
            const cost = rowCost(row);
            const incompatible = isIncompatible(row);
            const hasYield = row.itemType === "product" && !!product && Number(product.yieldPercentage) !== 100;
            return (
              <div key={row.key} className={`grid ${GRID_COLS} items-center gap-2 rounded-md px-1 py-1`}>
                <span className="text-xs text-neutral-400">{index + 1}</span>

                <select
                  value={row.itemType}
                  onChange={(e) => setRowType(row.key, e.target.value as ItemType)}
                  className="w-full rounded-md border border-neutral-200 px-2 py-2 text-sm"
                >
                  <option value="product">Producto</option>
                  <option value="subrecipe">Subreceta / PLU</option>
                </select>

                {row.itemType === "product" ? (
                  <SearchableSelect
                    name={`productId-${row.key}`}
                    options={products.map((p) => ({ id: p.id, label: `${p.name} (${UNIT_LABELS[p.baseUnit]})` }))}
                    value={row.productId}
                    onChange={(id) => handleProductChange(row.key, id)}
                    placeholder="Buscar producto..."
                  />
                ) : (
                  <SearchableSelect
                    name={`subRecipeId-${row.key}`}
                    options={subRecipes.map((r) => ({
                      id: r.id,
                      label: `${r.name} (${r.isMenuItem ? "PLU" : "Subreceta"}, ${UNIT_LABELS[r.yieldUnit]})`,
                    }))}
                    value={row.subRecipeId}
                    onChange={(id) => handleSubRecipeChange(row.key, id)}
                    placeholder="Buscar subreceta o PLU..."
                  />
                )}

                <input
                  type="number"
                  step="any"
                  min="0"
                  value={row.quantity}
                  onChange={(e) => updateRow(row.key, { quantity: e.target.value })}
                  placeholder="0"
                  className="w-full rounded-md border border-neutral-200 px-2 py-2 text-sm"
                />

                {row.itemType === "product" ? (
                  <select
                    value={row.unit}
                    onChange={(e) => updateRow(row.key, { unit: e.target.value as UnitValue })}
                    className="w-full rounded-md border border-neutral-200 px-2 py-2 text-sm"
                  >
                    {UNITS.map((unit) => (
                      <option
                        key={unit}
                        value={unit}
                        disabled={!!product && UNIT_META[unit].type !== UNIT_META[product.baseUnit].type}
                      >
                        {UNIT_LABELS[unit]}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="text-sm text-neutral-500">{subRecipe ? UNIT_LABELS[subRecipe.yieldUnit] : "-"}</span>
                )}

                <input
                  value={row.comment}
                  onChange={(e) => updateRow(row.key, { comment: e.target.value })}
                  placeholder="Ej. se cayo, caduco..."
                  className="w-full rounded-md border border-neutral-200 px-2 py-2 text-sm"
                />

                <div className="text-sm leading-tight text-neutral-700">
                  {incompatible ? (
                    <span
                      className="text-red-600"
                      title={`La unidad no es compatible con la unidad base del producto (${UNIT_LABELS[product!.baseUnit]}).`}
                    >
                      Unidad incompatible
                    </span>
                  ) : cost !== null ? (
                    <span>{formatMoney(cost)}</span>
                  ) : (
                    <span className="text-neutral-300">-</span>
                  )}
                  {hasYield && (
                    <select
                      value={row.costBasis}
                      onChange={(e) => updateRow(row.key, { costBasis: e.target.value as CostBasis })}
                      title={`Rendimiento configurado: ${Number(product!.yieldPercentage)}%`}
                      className="ml-2 rounded border border-neutral-200 px-1 py-0.5 text-xs text-neutral-600"
                    >
                      <option value="net">Con rendimiento</option>
                      <option value="gross">De compra</option>
                    </select>
                  )}
                </div>

                {rows.length > 1 ? (
                  <button
                    type="button"
                    onClick={() => removeRow(row.key)}
                    className="text-neutral-400 hover:text-red-600"
                    title="Quitar renglon"
                  >
                    ✕
                  </button>
                ) : (
                  <span />
                )}
              </div>
            );
          })}
        </div>

        <div className="mt-3 flex justify-end border-t border-neutral-100 pt-3">
          <p className="text-sm text-neutral-700">
            Costo total de la merma: <strong className="text-base">{formatMoney(grandTotal)}</strong>
          </p>
        </div>
      </div>

      <button
        type="button"
        onClick={addRow}
        className="rounded-md border border-neutral-200 bg-white px-3.5 py-2 text-sm font-medium text-neutral-700 shadow-xs transition-colors hover:border-neutral-300 hover:bg-neutral-50"
      >
        + Agregar otro renglon
      </button>

      {state?.error && <p className="text-sm text-red-600">{state.error}</p>}

      <div className="flex items-center gap-3 pt-2">
        <button
          type="submit"
          disabled={pending}
          className="rounded-md bg-neutral-900 px-3.5 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-neutral-800 disabled:opacity-50"
        >
          {pending ? "Guardando..." : rows.length > 1 ? `Guardar ${rows.length} mermas` : "Guardar merma"}
        </button>
        <Link href="/waste" className="text-sm text-neutral-500 hover:underline">
          Cancelar
        </Link>
      </div>
    </form>
  );
}
