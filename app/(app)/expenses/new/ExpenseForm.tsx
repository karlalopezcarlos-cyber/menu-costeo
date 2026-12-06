"use client";

import { useActionState, useMemo, useState } from "react";
import Link from "next/link";
import Decimal from "decimal.js";
import { blockEnterSubmit } from "@/lib/ui/block-enter-submit";
import SearchableSelect from "../../_components/SearchableSelect";
import { formatMoney } from "@/lib/format";
import { sinIva } from "@/lib/taxes";
import { createExpense, type ExpenseState } from "../actions";

const initialState: ExpenseState = {};

export default function ExpenseForm({
  categories,
  suppliers,
  conceptos,
  cuentas,
}: {
  /** `ivaRate` es la tasa que propone cada tipo de gasto, en por ciento: 16, no 0.16. */
  categories: { id: string; name: string; ivaRate: string }[];
  suppliers: { id: string; name: string }[];
  /** Productos de categorias marcadas como gasto: lo unico que se puede pagar aqui. */
  conceptos: {
    id: string;
    name: string;
    categoryName: string | null;
    /** El tipo de gasto que trae definido el concepto, cuando ya lo tiene. */
    tipo: { id: string; name: string; ivaRate: string } | null;
  }[];
  /** Cuentas donde hay dinero. Vacio para quien no tiene el panel de Cuentas. */
  cuentas: { id: string; name: string }[];
}) {
  const [state, formAction, pending] = useActionState(createExpense, initialState);
  const [productId, setProductId] = useState("");
  const [supplierId, setSupplierId] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [amount, setAmount] = useState("");
  /**
   * La tasa tecleada para ESTE gasto, o null para usar la que propone el tipo.
   *
   * Igual que en compras, donde la tasa viene del producto y se puede corregir renglon por
   * renglon. Antes aqui mandaba el tipo de gasto y punto, asi que un recibo sin factura -que no
   * trae IVA acreditable- se guardaba con el 16% de su tipo y el Estado de Resultados le
   * descontaba un impuesto que nadie puede acreditar.
   */
  const [ivaOverride, setIvaOverride] = useState<string | null>(null);

  const hayVariasCategorias =
    new Set(conceptos.map((c) => c.categoryName).filter(Boolean)).size > 1;

  const concepto = conceptos.find((c) => c.id === productId) ?? null;

  /**
   * El tipo sale del concepto cuando este lo trae, y solo se pregunta cuando no.
   *
   * La renta siempre es "Renta" y el agua siempre es "Servicios": el tipo es del concepto, no
   * del recibo. Preguntarlo en cada captura era ofrecer quince opciones de las que catorce no
   * aplican, y bastaba un despiste para que la renta cayera en "Otros gastos" y el Estado de
   * Resultados dejara de cuadrar. Para cambiarlo se va al producto, que es donde vive.
   */
  const tipo = concepto?.tipo ?? categories.find((c) => c.id === categoryId) ?? null;
  const tasa = ivaOverride ?? tipo?.ivaRate ?? "0";

  // El monto es lo que dice el recibo, con el IVA ya dentro, asi que el impuesto se saca
  // dividiendo y no multiplicando. Es al reves que en compras, donde se captura el subtotal.
  const desglose = useMemo(() => {
    const total = new Decimal(amount || 0);
    const puntos = Number(tasa);
    if (total.lte(0) || !Number.isFinite(puntos) || puntos <= 0) return null;
    const subtotal = sinIva(total, puntos);
    return {
      total: total.toNumber(),
      subtotal: subtotal.toNumber(),
      iva: total.minus(subtotal).toNumber(),
    };
  }, [amount, tasa]);

  return (
    <form
      action={formAction}
      onKeyDown={blockEnterSubmit}
      className="space-y-4 rounded-xl border border-neutral-200 bg-white p-5 shadow-sm"
    >
      {conceptos.length === 0 && (
        <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
          No hay conceptos de gasto en tu catalogo. Se dan de alta como productos (LUZ, RENTA,
          NOMINA) en una categoria marcada como <b>gasto</b>:{" "}
          <Link href="/products/new" className="font-medium underline">
            crea el producto
          </Link>{" "}
          y marca su categoria en{" "}
          <Link href="/settings/categories" className="font-medium underline">
            Configuracion &gt; Categorias
          </Link>
          .
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
        <div className="space-y-1">
          <label htmlFor="date" className="text-sm font-medium text-neutral-700">
            Fecha
          </label>
          <input
            id="date"
            name="date"
            type="date"
            required
            defaultValue={new Date().toISOString().slice(0, 10)}
            className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="productId" className="text-sm font-medium text-neutral-700">
            Concepto
          </label>
          <SearchableSelect
            name="productId"
            value={productId}
            onChange={(id) => {
              setProductId(id);
              setIvaOverride(null);
            }}
            placeholder="Escribe para buscar: luz, renta, nomina..."
            options={conceptos.map((concepto) => ({
              id: concepto.id,
              label: concepto.name,
              // La categoria solo cuando hay mas de una. Con una sola, repetirla en los veinte
              // renglones no distingue nada y solo tapa el nombre, que es lo que se lee.
              hint: hayVariasCategorias ? (concepto.categoryName ?? undefined) : undefined,
            }))}
          />
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-[1fr_1fr_5rem_1fr]">
        <div className="space-y-1">
          <label htmlFor="categoryId" className="text-sm font-medium text-neutral-700">
            Tipo de gasto
          </label>
          {concepto?.tipo ? (
            <>
              <input type="hidden" name="categoryId" value={concepto.tipo.id} />
              <div className="flex items-center justify-between gap-2 rounded-md border border-neutral-200 bg-neutral-50 px-3 py-2 text-sm text-neutral-700">
                <span>{concepto.tipo.name}</span>
                {/* En otra pestana y no en esta: cambiarlo no puede costar perder el gasto
                    que se esta capturando. */}
                <a
                  href={`/products/${concepto.id}/edit`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="shrink-0 text-xs text-neutral-500 underline-offset-2 hover:underline"
                >
                  Cambiar ↗
                </a>
              </div>
            </>
          ) : (
            <select
              id="categoryId"
              name="categoryId"
              value={categoryId}
              onChange={(e) => {
                setCategoryId(e.target.value);
                // Cambiar de tipo vuelve a proponer su tasa: lo tecleado era del tipo anterior.
                setIvaOverride(null);
              }}
              className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
            >
              <option value="">Sin tipo</option>
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </select>
          )}
        </div>
        <div className="space-y-1">
          <label htmlFor="amount" className="text-sm font-medium text-neutral-700">
            Monto
          </label>
          <input
            id="amount"
            name="amount"
            type="number"
            step="0.01"
            min="0"
            required
            placeholder="0.00"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="ivaRate" className="text-sm font-medium text-neutral-700">
            IVA %
          </label>
          <input
            id="ivaRate"
            name="ivaRate"
            type="number"
            step="0.01"
            min="0"
            max="100"
            value={tasa}
            onChange={(e) => setIvaOverride(e.target.value)}
            title="IVA de este gasto, en por ciento. Lo propone el tipo de gasto y se puede corregir."
            className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="invoiceFolio" className="text-sm font-medium text-neutral-700">
            Folio de factura (opcional)
          </label>
          <input
            id="invoiceFolio"
            name="invoiceFolio"
            placeholder="A-1234"
            className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
          />
        </div>
      </div>

      {/* El mismo desglose que en compras, al reves: alla se captura el subtotal y el impuesto
          se suma; aqui se captura lo que dice el recibo y el impuesto ya viene dentro. El
          subtotal es el numero que entra al Estado de Resultados. */}
      {desglose ? (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 rounded-md border border-neutral-200 bg-neutral-50 px-3 py-2 text-xs text-neutral-600">
          <span>
            Subtotal: <b className="text-neutral-900">{formatMoney(desglose.subtotal)}</b>
          </span>
          <span>
            IVA ({tasa}%): <b className="text-neutral-900">{formatMoney(desglose.iva)}</b>
          </span>
          <span>
            Total del recibo: <b className="text-neutral-900">{formatMoney(desglose.total)}</b>
          </span>
        </div>
      ) : (
        <p className="text-xs text-neutral-500">
          El monto es lo que dice el recibo, con el IVA ya incluido.
        </p>
      )}

      <div className="space-y-1">
        <label htmlFor="supplierId" className="text-sm font-medium text-neutral-700">
          Proveedor (opcional)
        </label>
        <SearchableSelect
          name="supplierId"
          value={supplierId}
          onChange={setSupplierId}
          placeholder="Escribe para buscar al proveedor..."
          // "Sin proveedor" va como una opcion mas y no como un boton aparte: es la unica forma
          // de volver a dejarlo vacio despues de haber elegido uno por equivocacion.
          options={[
            { id: "", label: "Sin proveedor" },
            ...suppliers.map((supplier) => ({ id: supplier.id, label: supplier.name })),
          ]}
        />
        <p className="text-xs text-neutral-500">
          Un gasto no genera cuenta por pagar: se registra lo que se pago, no lo que se debe. El
          proveedor es solo para saber a quien se le pago.
        </p>
      </div>

      {cuentas.length > 0 && (
        <div className="space-y-1">
          <label htmlFor="accountId" className="text-sm font-medium text-neutral-700">
            Con que cuenta se pago (opcional)
          </label>
          <select
            id="accountId"
            name="accountId"
            defaultValue=""
            className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
          >
            <option value="">Todavia no se paga</option>
            {cuentas.map((cuenta) => (
              <option key={cuenta.id} value={cuenta.id}>
                {cuenta.name}
              </option>
            ))}
          </select>
          <p className="text-xs text-neutral-500">
            Al elegir una, la salida de dinero se registra sola en esa cuenta. Dejalo en blanco
            si el gasto ya se capturo pero todavia no se paga.
          </p>
        </div>
      )}

      <div className="space-y-1">
        <label htmlFor="comment" className="text-sm font-medium text-neutral-700">
          Comentario (opcional)
        </label>
        <input
          id="comment"
          name="comment"
          placeholder="Ej. incluye recargo por pago tardio"
          className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
        />
      </div>

      <p className="text-xs text-neutral-500">
        El concepto sale del catalogo, no se escribe: asi &quot;LUZ&quot;, &quot;Luz&quot; y
        &quot;CFE&quot; no terminan siendo tres cosas distintas. ¿Falta uno?{" "}
        <Link href="/products/new" className="text-brand-600 underline-offset-2 hover:underline">
          Dalo de alta
        </Link>{" "}
        en una categoria marcada como gasto.
      </p>

      {state?.error && <p className="text-sm text-red-600">{state.error}</p>}

      <div className="flex items-center gap-3 pt-1">
        <button
          type="submit"
          disabled={pending}
          className="rounded-md bg-neutral-900 px-3.5 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-neutral-800 disabled:opacity-50"
        >
          {pending ? "Guardando..." : "Guardar gasto"}
        </button>
        <Link href="/expenses" className="text-sm text-neutral-500 hover:underline">
          Cancelar
        </Link>
      </div>
    </form>
  );
}
