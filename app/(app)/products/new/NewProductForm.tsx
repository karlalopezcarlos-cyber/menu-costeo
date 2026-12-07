"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import TaxFields from "../TaxFields";
import { UNITS, UNIT_LABELS } from "@/lib/units";
import { createProduct } from "../actions";

const initialState: { error?: string } = {};

export default function NewProductForm({
  categories,
  suppliers,
  tiposDeGasto,
}: {
  categories: { id: string; name: string; isExpense: boolean }[];
  suppliers: { id: string; name: string }[];
  /** Los tipos de gasto de la organizacion, para los conceptos de una categoria de gasto. */
  tiposDeGasto: { id: string; name: string }[];
}) {
  const [state, formAction, pending] = useActionState(createProduct, initialState);
  const [categoryId, setCategoryId] = useState("");
  const categoriaEsDeGasto = categories.find((c) => c.id === categoryId)?.isExpense ?? false;

  return (
    <form action={formAction} className="space-y-4 rounded-xl border border-neutral-200 bg-white shadow-sm p-5">
      <div className="space-y-1">
        <label htmlFor="name" className="text-sm font-medium text-neutral-700">
          Nombre
        </label>
        <input
          id="name"
          name="name"
          required
          placeholder="Ej. Leche entera"
          className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
        />
      </div>

      <div className="space-y-1">
        <label htmlFor="categoryId" className="text-sm font-medium text-neutral-700">
          Categoria (opcional)
        </label>
        <select
          id="categoryId"
          name="categoryId"
          value={categoryId}
          onChange={(e) => setCategoryId(e.target.value)}
          className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
        >
          <option value="">Sin categoria</option>
          {categories.map((category) => (
            <option key={category.id} value={category.id}>
              {category.name}
            </option>
          ))}
        </select>
        <Link href="/settings/categories" className="text-xs text-neutral-500 hover:underline">
          Administrar categorias
        </Link>
      </div>

      {/* El tipo de gasto vive aqui y no en cada captura: la renta siempre es "Renta". Solo
          aparece cuando la categoria es de gasto, porque en un insumo no significa nada. */}
      {categoriaEsDeGasto && (
        <div className="space-y-1">
          <label htmlFor="expenseCategoryId" className="text-sm font-medium text-neutral-700">
            Tipo de gasto
          </label>
          <select
            id="expenseCategoryId"
            name="expenseCategoryId"
            defaultValue={""}
            className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
          >
            <option value="">Sin tipo</option>
            {tiposDeGasto.map((tipo) => (
              <option key={tipo.id} value={tipo.id}>
                {tipo.name}
              </option>
            ))}
          </select>
          <p className="text-xs text-neutral-500">
            En que renglon del Estado de Resultados cae este concepto. Al registrar un gasto se
            toma de aqui y ya no se pregunta.
          </p>
        </div>
      )}

      <div className="space-y-1">
        <label htmlFor="defaultSupplierId" className="text-sm font-medium text-neutral-700">
          Proveedor habitual (opcional)
        </label>
        <select
          id="defaultSupplierId"
          name="defaultSupplierId"
          defaultValue={""}
          className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
        >
          <option value="">Sin proveedor habitual</option>
          {suppliers.map((supplier) => (
            <option key={supplier.id} value={supplier.id}>
              {supplier.name}
            </option>
          ))}
        </select>
        <p className="text-xs text-neutral-500">
          Con quien pides normalmente este producto. El pedido sugerido se desglosa con esto: un
          pedido por proveedor, listo para mandarle a cada uno. No limita nada, en la compra
          puedes capturar otro proveedor.
        </p>
      </div>

      <div className="space-y-1">
        <label htmlFor="baseUnit" className="text-sm font-medium text-neutral-700">
          Unidad base (en la que se miden las recetas)
        </label>
        <select
          id="baseUnit"
          name="baseUnit"
          required
          defaultValue="L"
          className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
        >
          {UNITS.map((unit) => (
            <option key={unit} value={unit}>
              {UNIT_LABELS[unit]}
            </option>
          ))}
        </select>
      </div>

      <div className="space-y-1">
        <label htmlFor="yieldPercentage" className="text-sm font-medium text-neutral-700">
          Rendimiento (%)
        </label>
        <input
          id="yieldPercentage"
          name="yieldPercentage"
          type="number"
          step="any"
          min="1"
          max="100"
          defaultValue={100}
          className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
        />
        <p className="text-xs text-neutral-500">
          100% = sin merma. Si el producto rinde menos de lo que compras (ej. cilantro que pierde 20%
          al limpiarlo, o una lata donde solo aprovechas el neto), captura el % que realmente
          aprovechas y el costo se ajustara automaticamente al registrar compras.
        </p>
      </div>

      {/* El mismo costo de arranque que ya traia la carga masiva. Sin el, un producto dado de
          alta a mano costea recetas en cero hasta que se le capture su primera compra, y eso no
          se nota: la receta simplemente sale mas barata de lo que es. */}
      <div className="space-y-1">
        <label htmlFor="purchaseUnitCost" className="text-sm font-medium text-neutral-700">
          Costo de partida (opcional)
        </label>
        <div className="relative">
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-neutral-400">
            $
          </span>
          <input
            id="purchaseUnitCost"
            name="purchaseUnitCost"
            type="number"
            step="any"
            min="0"
            placeholder="0.00"
            className="w-full rounded-md border border-neutral-200 py-2 pl-7 pr-3 text-sm"
          />
        </div>
        <p className="text-xs text-neutral-500">
          Lo que te cuesta HOY una unidad base, sin IVA: si la unidad base es KG, el precio del
          kilo. Escribelo tal como lo pagas; si el rendimiento es menor a 100, el sistema le aplica
          la merma solo. Sirve para que las recetas no costeen en cero mientras no haya compras, y
          en cuanto captures una compra de este producto, esa compra manda. Vacio = sin costo.
        </p>
      </div>

      <TaxFields />

      <div className="space-y-1 rounded-md border border-neutral-200 p-3">
        <div className="flex items-center gap-2">
          <input id="isProcessed" name="isProcessed" type="checkbox" className="h-4 w-4" />
          <label htmlFor="isProcessed" className="text-sm font-medium text-neutral-700">
            Se obtiene por proceso, no se compra
          </label>
        </div>
        <p className="pl-6 text-xs text-neutral-500">
          Para productos que salen de limpiar o habilitar otro, como CAMARON LIMPIO. Su costo lo
          fija cada limpieza en Transformaciones, y no aparece como opcion al capturar compras.
          Dejale el rendimiento en 100: su merma se mide en la limpieza, no aqui.
        </p>
      </div>

      <div className="space-y-2 rounded-md border border-neutral-200 p-3">
        <p className="text-sm font-medium text-neutral-700">Presentacion de compra fija (opcional)</p>
        <p className="text-xs text-neutral-500">
          Si este producto se compra y se cuenta por pieza con un contenido fijo (ej. una botella
          de 750 ML, una caja de 12 piezas), captura aqui el nombre y el contenido. Podras comprar y
          contar inventario en piezas (&quot;1 botella&quot;) y el sistema seguira costeando en la
          unidad base.
        </p>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1">
            <label htmlFor="presentationUnitLabel" className="text-xs font-medium text-neutral-700">
              Nombre (ej. Botella)
            </label>
            <input
              id="presentationUnitLabel"
              name="presentationUnitLabel"
              placeholder="Botella"
              className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="presentationUnitQty" className="text-xs font-medium text-neutral-700">
              Contenido (en la unidad base)
            </label>
            <input
              id="presentationUnitQty"
              name="presentationUnitQty"
              type="number"
              step="any"
              min="0"
              placeholder="750"
              className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
            />
          </div>
        </div>
      </div>

      {state?.error && <p className="text-sm text-red-600">{state.error}</p>}

      <div className="flex items-center gap-3 pt-2">
        <button
          type="submit"
          disabled={pending}
          className="rounded-md bg-neutral-900 px-3.5 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-neutral-800 disabled:opacity-50"
        >
          {pending ? "Guardando..." : "Guardar"}
        </button>
        <Link href="/products" className="text-sm text-neutral-500 hover:underline">
          Cancelar
        </Link>
      </div>
    </form>
  );
}
