"use client";

import { useActionState, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Decimal from "decimal.js";
import SearchableSelect from "../../_components/SearchableSelect";
import { formatMoney } from "@/lib/format";
import { montoSinIva, totalDeGasto } from "@/lib/gastos/desglose";
import {
  actualizarConceptoDeGasto,
  borrarConceptoDeGasto,
  type EstadoDeEdicion,
} from "./actions";

const inicial: EstadoDeEdicion = {};

export type ConceptoDelCatalogo = {
  id: string;
  name: string;
  categoryName: string | null;
  /** El tipo de gasto que ya trae definido el concepto, cuando lo tiene. */
  tipo: { id: string; name: string } | null;
};

/**
 * Un concepto del papel, abierto para corregirlo.
 *
 * El concepto sale del catalogo y no es texto libre, igual que al capturar. El tipo de gasto
 * solo se pregunta cuando el concepto todavia no trae el suyo: la renta siempre es "Renta" y
 * el agua siempre es "Servicios", y eso se arregla en el producto, no aqui.
 */
export default function ConceptoDelPapel({
  expenseId,
  productId,
  concept,
  categoryId,
  categoryName,
  amount,
  ivaRate,
  comment,
  pago,
  capturadoPor,
  capturadoEl,
  conceptos,
  tipos,
  bloqueado,
}: {
  expenseId: string;
  productId: string | null;
  /** El nombre guardado. Puede no coincidir con el del catalogo si lo renombraron despues. */
  concept: string;
  categoryId: string | null;
  categoryName: string | null;
  amount: string;
  ivaRate: string;
  comment: string | null;
  pago: { accountName: string; amount: number; conciliado: boolean } | null;
  capturadoPor: string | null;
  capturadoEl: string;
  conceptos: ConceptoDelCatalogo[];
  tipos: { id: string; name: string }[];
  bloqueado: boolean;
}) {
  const router = useRouter();
  const [state, formAction, pending] = useActionState(actualizarConceptoDeGasto, inicial);
  const [borrando, startBorrado] = useTransition();
  const [errorAlBorrar, setErrorAlBorrar] = useState<string | null>(null);

  const [elegido, setElegido] = useState(productId ?? "");
  const [tipoElegido, setTipoElegido] = useState(categoryId ?? "");
  const [iva, setIva] = useState(ivaRate);
  // Se teclea el total con IVA, igual que al capturar y que en compras. Lo guardado sigue
  // siendo el monto sin IVA, asi que al abrir hay que volverlo a subir con su impuesto; si
  // aqui se pidiera el neto y alla el bruto, el mismo recibo se capturaria distinto segun por
  // donde se entrara, y eso se paga con un gasto mal registrado.
  const [total, setTotal] = useState(() =>
    String(totalDeGasto(amount || 0, ivaRate || 0)),
  );

  /** Lo que de verdad se guarda: el total tecleado menos el IVA que trae adentro. */
  const monto = useMemo(() => montoSinIva(total || 0, iva || 0), [total, iva]);

  const porId = useMemo(() => new Map(conceptos.map((c) => [c.id, c])), [conceptos]);
  const tipoDelConcepto = porId.get(elegido)?.tipo ?? null;

  const sinImpuesto = useMemo(() => {
    try {
      const n = new Decimal(monto || 0);
      if (!n.isFinite() || n.lte(0)) return null;
      return n.toNumber();
    } catch {
      return null;
    }
  }, [monto]);

  function eliminar() {
    if (
      !confirm(
        `¿Quitar "${concept}" de este papel?\n\n` +
          `Se borra el concepto por ${formatMoney(Number(amount))}, y con el la salida de dinero ` +
          `de la cuenta si se habia pagado. Esta accion no se puede deshacer.`,
      )
    ) {
      return;
    }
    setErrorAlBorrar(null);
    startBorrado(async () => {
      const resultado = await borrarConceptoDeGasto(expenseId);
      if (resultado?.error) {
        setErrorAlBorrar(resultado.error);
        return;
      }
      // Si era el ultimo concepto, el papel ya no existe y quedarse aqui seria ver una pantalla
      // de algo borrado.
      if (resultado?.papelVacio) router.push("/expenses");
      else router.refresh();
    });
  }

  return (
    <div className="rounded-xl border border-neutral-200 bg-white p-4 shadow-sm">
      <form action={formAction} className="space-y-3">
        <input type="hidden" name="expenseId" value={expenseId} />
        <input type="hidden" name="categoryId" value={tipoDelConcepto?.id ?? tipoElegido} />

        <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_8rem_5.5rem]">
          <div className="space-y-1">
            <label className="text-xs font-medium text-neutral-500">Concepto</label>
            {bloqueado ? (
              <p className="rounded-md border border-neutral-100 bg-neutral-50 px-3 py-2 text-sm text-neutral-700">
                {concept}
              </p>
            ) : (
              <SearchableSelect
                name="productId"
                value={elegido}
                onChange={setElegido}
                placeholder={concept || "Buscar concepto..."}
                options={conceptos.map((c) => ({
                  id: c.id,
                  label: c.name,
                  hint: c.tipo?.name ?? c.categoryName ?? undefined,
                }))}
              />
            )}
          </div>
          <div className="space-y-1">
            <label htmlFor={`monto-${expenseId}`} className="text-xs font-medium text-neutral-500">
              Total con IVA
            </label>
            {/* Lo que viaja al servidor sigue siendo el monto sin IVA: la base no cambio. */}
            <input type="hidden" name="amount" value={monto} />
            <input
              id={`monto-${expenseId}`}
              type="text"
              inputMode="decimal"
              required
              disabled={bloqueado}
              value={total}
              onChange={(e) => setTotal(e.target.value)}
              title="Lo que dice el papel, con IVA adentro. La app saca el monto sin IVA."
              className="w-full rounded-md border border-neutral-200 px-3 py-2 text-right text-sm tabular-nums disabled:bg-neutral-50"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor={`iva-${expenseId}`} className="text-xs font-medium text-neutral-500">
              IVA %
            </label>
            <input
              id={`iva-${expenseId}`}
              name="ivaRate"
              type="text"
              inputMode="decimal"
              disabled={bloqueado}
              value={iva}
              onChange={(e) => setIva(e.target.value)}
              className="w-full rounded-md border border-neutral-200 px-3 py-2 text-right text-sm tabular-nums disabled:bg-neutral-50"
            />
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1.5fr)]">
          <div className="space-y-1">
            <label
              htmlFor={`comentario-${expenseId}`}
              className="text-xs font-medium text-neutral-500"
            >
              Comentario
            </label>
            <input
              id={`comentario-${expenseId}`}
              name="comment"
              type="text"
              maxLength={200}
              disabled={bloqueado}
              defaultValue={comment ?? ""}
              className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm disabled:bg-neutral-50"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-neutral-500">Tipo de gasto</label>
            {tipoDelConcepto ? (
              <p className="rounded-md border border-neutral-100 bg-neutral-50 px-3 py-2 text-sm text-neutral-600">
                {tipoDelConcepto.name}
                <span className="ml-1 text-xs text-neutral-400">(lo trae el concepto)</span>
              </p>
            ) : bloqueado ? (
              <p className="rounded-md border border-neutral-100 bg-neutral-50 px-3 py-2 text-sm text-neutral-600">
                {categoryName ?? "Sin tipo"}
              </p>
            ) : (
              <select
                value={tipoElegido}
                onChange={(e) => setTipoElegido(e.target.value)}
                className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
              >
                <option value="">Sin tipo</option>
                {tipos.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>

        <p className="text-xs text-neutral-500">
          {sinImpuesto !== null ? <>Monto sin IVA {formatMoney(sinImpuesto)} · </> : null}
          {pago ? (
            <>
              Pagado desde {pago.accountName} ({formatMoney(pago.amount)})
              {pago.conciliado ? " · conciliado" : ""} ·{" "}
            </>
          ) : (
            <>Sin pagar desde una cuenta · </>
          )}
          Capturado por {capturadoPor ?? "alguien que ya no esta en el sistema"} el {capturadoEl}
        </p>

        {state.error && <p className="text-sm text-red-600">{state.error}</p>}
        {errorAlBorrar && <p className="text-sm text-red-600">{errorAlBorrar}</p>}

        {!bloqueado && (
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={pending || borrando}
              className="rounded-md bg-neutral-900 px-3.5 py-2 text-sm font-medium text-white shadow-xs transition-colors hover:bg-neutral-800 disabled:opacity-50"
            >
              {pending ? "Guardando..." : "Guardar concepto"}
            </button>
            <button
              type="button"
              onClick={eliminar}
              disabled={pending || borrando}
              className="text-sm text-neutral-400 transition-colors hover:text-red-600 disabled:opacity-50"
            >
              {borrando ? "Eliminando..." : "Eliminar concepto"}
            </button>
          </div>
        )}
      </form>
    </div>
  );
}
