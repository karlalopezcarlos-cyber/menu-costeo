"use client";

import { useActionState, useMemo, useState } from "react";
import Link from "next/link";
import Decimal from "decimal.js";
import { blockEnterSubmit } from "@/lib/ui/block-enter-submit";
import SearchableSelect from "../../_components/SearchableSelect";
import { formatMoney } from "@/lib/format";
import { desgloseDeRecibo, montoSinIva } from "@/lib/gastos/desglose";
import { createExpense, type ExpenseState } from "../actions";

const initialState: ExpenseState = {};

/** Una sola definicion para el encabezado y los renglones: si se separan, dejan de alinearse. */
const COLUMNAS = "sm:grid-cols-[minmax(0,2fr)_minmax(0,1.5fr)_4.5rem_7.5rem_7rem_4rem]";

type Concepto = {
  id: string;
  name: string;
  categoryName: string | null;
  /** El tipo de gasto que trae definido el concepto, cuando ya lo tiene. */
  tipo: { id: string; name: string; ivaRate: string } | null;
};

type Renglon = {
  key: string;
  productId: string;
  /**
   * Lo que dice el papel: el TOTAL, con IVA adentro.
   *
   * Se captura en bruto, igual que en compras. Antes se pedia el monto sin IVA y quien
   * capturaba tenia que dividir de cabeza un recibo de $500 para teclear 431.034483, lo que
   * sobra como paso y se equivoca facil. Lo que se guarda sigue siendo el monto sin IVA --eso
   * no cambio--, nada mas que ahora lo saca la app.
   */
  total: string;
  /** La tasa tecleada para ESTE renglon, o null para usar la que propone su tipo. */
  ivaOverride: string | null;
  /** Solo se usa cuando el concepto todavia no trae su tipo definido en el producto. */
  categoryId: string;
};

let contador = 0;
function renglonVacio(): Renglon {
  contador += 1;
  return { key: `r${contador}`, productId: "", total: "", ivaOverride: null, categoryId: "" };
}

export default function ExpenseForm({
  categories,
  suppliers,
  conceptos,
  cuentas,
  proveedorSugerido,
}: {
  /** `ivaRate` es la tasa que propone cada tipo de gasto, en por ciento: 16, no 0.16. */
  categories: { id: string; name: string; ivaRate: string }[];
  suppliers: { id: string; name: string }[];
  /** Productos de categorias marcadas como gasto: lo unico que se puede pagar aqui. */
  conceptos: Concepto[];
  /** Cuentas donde hay dinero. Vacio para quien no tiene el panel de Cuentas. */
  cuentas: { id: string; name: string }[];
  /** A quien se le pago la ultima vez cada concepto, para proponerlo sin obligar a nada. */
  proveedorSugerido: Record<string, string>;
}) {
  const [state, formAction, pending] = useActionState(createExpense, initialState);
  const [renglones, setRenglones] = useState<Renglon[]>([renglonVacio()]);
  const [supplierId, setSupplierId] = useState("");
  // Una vez que alguien elige proveedor a mano, la sugerencia deja de pisarlo.
  const [proveedorElegidoAMano, setProveedorElegidoAMano] = useState(false);

  const conceptoPorId = useMemo(() => new Map(conceptos.map((c) => [c.id, c])), [conceptos]);
  const tipoPorId = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const hayVariasCategorias =
    new Set(conceptos.map((c) => c.categoryName).filter(Boolean)).size > 1;

  /**
   * La tasa que le toca a un renglon: la tecleada, o la que propone su tipo.
   *
   * El tipo sale del concepto cuando este lo trae, y solo se pregunta cuando no. La renta
   * siempre es "Renta" y el agua siempre es "Servicios": el tipo es del concepto, no del
   * recibo, y preguntarlo en cada captura era ofrecer quince opciones de las que catorce no
   * aplican. Para cambiarlo se va al producto, que es donde vive.
   */
  function tasaDe(renglon: Renglon): string {
    if (renglon.ivaOverride !== null) return renglon.ivaOverride;
    const concepto = conceptoPorId.get(renglon.productId);
    if (concepto?.tipo) return concepto.tipo.ivaRate;
    return tipoPorId.get(renglon.categoryId)?.ivaRate ?? "0";
  }

  function cambiar(key: string, cambios: Partial<Renglon>) {
    setRenglones((previos) => previos.map((r) => (r.key === key ? { ...r, ...cambios } : r)));
  }

  /**
   * Cada campo se redondea, al salir de el, a los decimales que de verdad tiene.
   *
   * El total y la tasa llevan dos: un papel no trae milesimas de peso. El monto sin IVA que
   * se deriva de ellos SI lleva seis, los mismos que la columna de la base, y por una razon
   * que ya nos mordio: el monto sin IVA de un recibo de $500 al 16% es 431.034482758..., y
   * dejarlo en 431.03 hace que el total vuelva a decir $499.99 contra un papel que dice
   * $500.00.
   */
  function alSalirDelCampo(key: string, campo: "total" | "ivaOverride", crudo: string) {
    const texto = crudo.trim();
    if (!texto) return;
    let n: Decimal;
    try {
      n = new Decimal(texto);
    } catch {
      return;
    }
    if (!n.isFinite()) return;
    // toString y no toFixed: "431.03" no se convierte en "431.030000".
    const redondeado = n.toDecimalPlaces(2).toString();
    if (redondeado !== texto) cambiar(key, { [campo]: redondeado });
  }

  function elegirConcepto(key: string, productId: string) {
    // Lo tecleado era de otro concepto: ni la tasa ni el tipo elegido a mano siguen valiendo.
    cambiar(key, { productId, ivaOverride: null, categoryId: "" });

    // El proveedor se propone, no se impone: solo cuando esta vacio y nadie lo ha tocado.
    const sugerido = proveedorSugerido[productId];
    if (sugerido && !proveedorElegidoAMano && !supplierId) setSupplierId(sugerido);
  }

  /** Lo que se guarda: el total tecleado, menos el IVA que trae adentro. */
  function sinIvaDe(renglon: Renglon): string {
    return montoSinIva(renglon.total || 0, tasaDe(renglon));
  }

  const totales = useMemo(
    () =>
      desgloseDeRecibo(
        renglones.map((r) => ({ amount: sinIvaDe(r), ivaRate: tasaDe(r) })),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [renglones, conceptoPorId, tipoPorId],
  );

  const cargaUtil = JSON.stringify(
    renglones
      .filter((r) => r.productId)
      .map((r) => ({
        productId: r.productId,
        // Lo que viaja al servidor sigue siendo el monto SIN IVA: la base no cambio, nada mas
        // cambio lo que se teclea.
        amount: sinIvaDe(r),
        ivaRate: tasaDe(r),
        categoryId: r.categoryId || null,
      })),
  );

  return (
    <form
      action={formAction}
      onKeyDown={blockEnterSubmit}
      className="space-y-4 rounded-xl border border-neutral-200 bg-white p-5 shadow-sm"
    >
      <input type="hidden" name="renglones" value={cargaUtil} />
      <input type="hidden" name="supplierId" value={supplierId} />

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

      {/* Varios renglones porque un ticket de limpieza trae cloro, fabuloso y fibras en el mismo
          papel. Cada uno se guarda como su propio gasto, con su tipo y su renglon del Estado de
          Resultados; lo que comparten -fecha, folio, proveedor, cuenta- se captura una sola vez.

          Es una rejilla y no una tabla con scroll, como en compras y en mermas: un contenedor
          con overflow recorta la lista del buscador, que es justo lo que hay que poder leer. */}
      <div className="space-y-2">
        <div className={`hidden gap-2 px-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-500 sm:grid ${COLUMNAS}`}>
          <span>Concepto</span>
          <span>Tipo de gasto</span>
          {/* El mismo orden que en compras --impuesto, total, lo que resulta--, porque son la
              misma captura hecha dos veces y cambiarles el acomodo hace que la mano se
              equivoque de casilla al pasar de una a la otra. */}
          <span className="text-right">Impuesto</span>
          <span className="text-right">Total con IVA</span>
          <span className="text-right">Monto sin IVA</span>
          <span />
        </div>

        {renglones.map((renglon) => {
          const concepto = conceptoPorId.get(renglon.productId);
          return (
            <div key={renglon.key} className={`grid items-start gap-2 ${COLUMNAS}`}>
              <SearchableSelect
                name={`concepto-${renglon.key}`}
                value={renglon.productId}
                onChange={(id) => elegirConcepto(renglon.key, id)}
                placeholder="Busca: cloro, luz, renta..."
                options={conceptos.map((c) => ({
                  id: c.id,
                  label: c.name,
                  // La categoria solo cuando hay mas de una. Con una sola, repetirla en todos
                  // los renglones no distingue nada y solo tapa el nombre.
                  hint: hayVariasCategorias ? (c.categoryName ?? undefined) : undefined,
                }))}
              />

              {concepto?.tipo ? (
                <div className="flex items-center justify-between gap-2 rounded-md border border-neutral-200 bg-neutral-50 px-3 py-2 text-sm text-neutral-700">
                  <span className="truncate" title={concepto.tipo.name}>
                    {concepto.tipo.name}
                  </span>
                  {/* En otra pestana y no en esta: cambiarlo no puede costar perder lo que se
                      esta capturando. */}
                  <a
                    href={`/products/${concepto.id}/edit`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="shrink-0 text-xs text-neutral-500 underline-offset-2 hover:underline"
                  >
                    Cambiar ↗
                  </a>
                </div>
              ) : (
                <select
                  value={renglon.categoryId}
                  onChange={(e) =>
                    cambiar(renglon.key, { categoryId: e.target.value, ivaOverride: null })
                  }
                  disabled={!renglon.productId}
                  className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm disabled:bg-neutral-50"
                >
                  <option value="">Sin tipo</option>
                  {categories.map((category) => (
                    <option key={category.id} value={category.id}>
                      {category.name}
                    </option>
                  ))}
                </select>
              )}

              <input
                type="number"
                step="any"
                min="0"
                max="100"
                aria-label="IVA en por ciento"
                value={tasaDe(renglon)}
                onBlur={(e) => alSalirDelCampo(renglon.key, "ivaOverride", e.target.value)}
                // Se selecciona al entrar: el campo trae un 0 y, sin esto, teclear 20 dejaba
                // "020" en pantalla.
                onFocus={(e) => e.target.select()}
                onChange={(e) => cambiar(renglon.key, { ivaOverride: e.target.value })}
                title="IVA de este renglon, en por ciento. Lo propone el tipo de gasto y se puede corregir."
                className="w-full rounded-md border border-neutral-200 px-2 py-2 text-right text-sm"
              />

              <input
                type="number"
                step="any"
                min="0"
                placeholder="0.00"
                aria-label="Total con IVA, como viene en el papel"
                title="Lo que dice el papel, con IVA adentro. La app saca el monto sin IVA."
                value={renglon.total}
                onChange={(e) => cambiar(renglon.key, { total: e.target.value })}
                onBlur={(e) => alSalirDelCampo(renglon.key, "total", e.target.value)}
                className="w-full rounded-md border border-neutral-200 px-3 py-2 text-right text-sm"
              />

              {/* El monto sin IVA, que es lo que se guarda y lo que entra al Estado de
                  Resultados. Se muestra porque es el numero con el que despues se compara el
                  gasto, y porque ver de donde salio da confianza en lo que se esta capturando. */}
              <div className="py-2 text-right text-sm tabular-nums text-neutral-700">
                {Number(renglon.total) > 0 ? (
                  formatMoney(Number(sinIvaDe(renglon)))
                ) : (
                  <span className="text-neutral-300">—</span>
                )}
              </div>

              <div className="py-2 text-right">
                {renglones.length > 1 && (
                  <button
                    type="button"
                    onClick={() =>
                      setRenglones((previos) => previos.filter((r) => r.key !== renglon.key))
                    }
                    className="text-xs text-neutral-400 transition-colors hover:text-red-600"
                  >
                    Quitar
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => setRenglones((previos) => [...previos, renglonVacio()])}
          className="rounded-md border border-neutral-200 px-3 py-1.5 text-sm font-medium text-neutral-700 transition-colors hover:bg-neutral-50"
        >
          Agregar concepto
        </button>
        {totales.total > 0 && (
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1 rounded-md border border-neutral-200 bg-neutral-50 px-3 py-2 text-xs text-neutral-600">
            <span>
              Subtotal: <b className="text-neutral-900">{formatMoney(totales.subtotal)}</b>
            </span>
            <span>
              IVA: <b className="text-neutral-900">{formatMoney(totales.iva)}</b>
            </span>
            <span>
              Total del recibo: <b className="text-neutral-900">{formatMoney(totales.total)}</b>
            </span>
          </div>
        )}
      </div>

      <div className="space-y-1">
        <label className="text-sm font-medium text-neutral-700">Proveedor (opcional)</label>
        <SearchableSelect
          name="proveedor-visible"
          value={supplierId}
          onChange={(id) => {
            setSupplierId(id);
            setProveedorElegidoAMano(true);
          }}
          placeholder="Escribe para buscar al proveedor..."
          // "Sin proveedor" va como una opcion mas y no como un boton aparte: es la unica forma
          // de volver a dejarlo vacio despues de haber elegido uno por equivocacion.
          options={[
            { id: "", label: "Sin proveedor" },
            ...suppliers.map((supplier) => ({ id: supplier.id, label: supplier.name })),
          ]}
        />
        <p className="text-xs text-neutral-500">
          Se propone solo el ultimo al que se le pago ese concepto. Un gasto no genera cuenta por
          pagar: se registra lo que se pago, no lo que se debe.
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
            Al elegir una, la salida de dinero se registra sola en esa cuenta, una por renglon.
            Dejalo en blanco si el gasto ya se capturo pero todavia no se paga.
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
          {pending ? "Guardando..." : renglones.length > 1 ? "Guardar gastos" : "Guardar gasto"}
        </button>
        <Link href="/expenses" className="text-sm text-neutral-500 hover:underline">
          Cancelar
        </Link>
      </div>
    </form>
  );
}
