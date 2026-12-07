"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { formatMoney } from "@/lib/format";
import { conIva } from "@/lib/taxes";
import { createOtroIngreso, type OtroIngresoState } from "../actions";

const initialState: OtroIngresoState = {};

function hoyEnMexico(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date());
}

export default function OtroIngresoForm({
  grupos,
  cuentas,
}: {
  grupos: { id: string; name: string }[];
  cuentas: { id: string; name: string }[];
}) {
  const [state, formAction, pending] = useActionState(createOtroIngreso, initialState);
  const [amount, setAmount] = useState("");
  const [ivaRate, setIvaRate] = useState("0");

  const monto = Number(amount) || 0;
  const total = conIva(monto, Number(ivaRate) || 0);

  return (
    <form
      action={formAction}
      className="space-y-4 rounded-xl border border-neutral-200 bg-white p-5 shadow-sm"
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <label htmlFor="date" className="text-sm font-medium text-neutral-700">
            Fecha
          </label>
          <input
            id="date"
            name="date"
            type="date"
            required
            defaultValue={hoyEnMexico()}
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
            className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
          />
        </div>
      </div>

      <div className="space-y-1">
        <label htmlFor="concept" className="text-sm font-medium text-neutral-700">
          Que fue
        </label>
        <input
          id="concept"
          name="concept"
          required
          placeholder="Ej. Renta del local de enfrente, venta de aceite usado"
          className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
        />
      </div>

      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_8rem_6rem]">
        <div className="space-y-1">
          <label htmlFor="costGroupId" className="text-sm font-medium text-neutral-700">
            Grupo
          </label>
          <select
            id="costGroupId"
            name="costGroupId"
            defaultValue=""
            className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
          >
            <option value="">Sin grupo</option>
            {grupos.map((grupo) => (
              <option key={grupo.id} value={grupo.id}>
                {grupo.name}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <label htmlFor="amount" className="text-sm font-medium text-neutral-700">
            Monto sin IVA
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
            className="w-full rounded-md border border-neutral-200 px-3 py-2 text-right text-sm"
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
            value={ivaRate}
            // Se selecciona al entrar: el campo trae un 0 y, sin esto, teclear 16 deja "016".
            onFocus={(e) => e.target.select()}
            onChange={(e) => setIvaRate(e.target.value)}
            className="w-full rounded-md border border-neutral-200 px-3 py-2 text-right text-sm"
          />
        </div>
      </div>

      <p className="text-xs text-neutral-500">
        El grupo decide en que columna del Estado de Resultados cae este ingreso, igual que la
        categoria de un platillo decide donde cae una venta. El monto va <b>sin IVA</b>: ese es el
        que entra al reporte, porque el impuesto no es tuyo. A la cuenta entra el total.
      </p>

      {monto > 0 && (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 rounded-md border border-neutral-200 bg-neutral-50 px-3 py-2 text-xs text-neutral-600">
          <span>
            Monto: <b className="text-neutral-900">{formatMoney(monto)}</b>
          </span>
          <span>
            IVA: <b className="text-neutral-900">{formatMoney(total - monto)}</b>
          </span>
          <span>
            Entra a la cuenta: <b className="text-neutral-900">{formatMoney(total)}</b>
          </span>
        </div>
      )}

      {cuentas.length > 0 && (
        <div className="space-y-1">
          <label htmlFor="accountId" className="text-sm font-medium text-neutral-700">
            A que cuenta entro (opcional)
          </label>
          <select
            id="accountId"
            name="accountId"
            defaultValue=""
            className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
          >
            <option value="">Todavia no cae el dinero</option>
            {cuentas.map((cuenta) => (
              <option key={cuenta.id} value={cuenta.id}>
                {cuenta.name}
              </option>
            ))}
          </select>
          <p className="text-xs text-neutral-500">
            Al elegir una, la entrada de dinero se registra sola en esa cuenta. Dejalo en blanco si
            el ingreso ya se pacto pero todavia no te pagan.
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
          placeholder="Ej. corresponde a noviembre"
          className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
        />
      </div>

      {state?.error && <p className="text-sm text-red-600">{state.error}</p>}

      <div className="flex items-center gap-3 pt-1">
        <button
          type="submit"
          disabled={pending}
          className="rounded-md bg-neutral-900 px-3.5 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-neutral-800 disabled:opacity-50"
        >
          {pending ? "Guardando..." : "Guardar ingreso"}
        </button>
        <Link href="/otros-ingresos" className="text-sm text-neutral-500 hover:underline">
          Cancelar
        </Link>
      </div>
    </form>
  );
}
