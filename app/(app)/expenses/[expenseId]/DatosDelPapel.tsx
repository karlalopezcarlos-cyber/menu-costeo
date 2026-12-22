"use client";

import Link from "next/link";
import { useActionState } from "react";
import { actualizarPapelDeGasto, type EstadoDeEdicion } from "./actions";

const inicial: EstadoDeEdicion = {};

/**
 * Fecha, proveedor y folio: los datos del papel, no de un concepto.
 *
 * Se guardan de un jalon para todos los conceptos de la factura, igual que en compras: son del
 * documento. Cambiar aqui la fecha mueve tambien la salida de dinero de los que se pagaron.
 */
export default function DatosDelPapel({
  expenseId,
  date,
  supplierId,
  invoiceFolio,
  suppliers,
  bloqueo,
  paymentHref,
}: {
  expenseId: string;
  date: string;
  supplierId: string;
  invoiceFolio: string;
  suppliers: { id: string; name: string }[];
  /** Por que no se puede editar, o null. Con motivo se explica y no se pinta el formulario. */
  bloqueo: string | null;
  paymentHref: string | null;
}) {
  const [state, formAction, pending] = useActionState(actualizarPapelDeGasto, inicial);

  if (bloqueo) {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
        {bloqueo}
        {paymentHref && (
          <>
            {" "}
            Quita el pago en{" "}
            <Link href={paymentHref} className="font-medium underline">
              Pagos
            </Link>{" "}
            y vuelve aqui.
          </>
        )}
      </div>
    );
  }

  return (
    <form action={formAction} className="rounded-xl border border-neutral-200 bg-white p-4 shadow-sm">
      <input type="hidden" name="expenseId" value={expenseId} />
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1">
          <label htmlFor="papelProveedor" className="text-xs font-medium text-neutral-500">
            Proveedor
          </label>
          <select
            id="papelProveedor"
            name="supplierId"
            defaultValue={supplierId}
            className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
          >
            <option value="">Sin proveedor</option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <label htmlFor="papelFecha" className="text-xs font-medium text-neutral-500">
            Fecha
          </label>
          <input
            id="papelFecha"
            name="date"
            type="date"
            required
            defaultValue={date}
            className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="papelFolio" className="text-xs font-medium text-neutral-500">
            Folio de factura
          </label>
          <input
            id="papelFolio"
            name="invoiceFolio"
            type="text"
            maxLength={60}
            defaultValue={invoiceFolio}
            placeholder="Sin factura"
            className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
          />
        </div>
      </div>

      {state.error && <p className="mt-3 text-sm text-red-600">{state.error}</p>}

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button
          type="submit"
          disabled={pending}
          className="rounded-md border border-neutral-200 bg-white px-3.5 py-2 text-sm font-medium text-neutral-700 shadow-xs transition-colors hover:border-neutral-300 hover:bg-neutral-50 disabled:opacity-50"
        >
          {pending ? "Guardando..." : "Guardar datos de la factura"}
        </button>
        <span className="text-xs text-neutral-500">
          Aplica a todos los conceptos de este papel.
        </span>
      </div>
    </form>
  );
}
