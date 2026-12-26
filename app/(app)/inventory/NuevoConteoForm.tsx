"use client";

import { useActionState } from "react";
import { createInventoryCount, type ConteoState } from "./actions";
import SelectorDeAlmacen from "../_components/SelectorDeAlmacen";
import type { AlmacenParaCapturar } from "@/lib/almacenes/captura";

const inicial: ConteoState = {};

function hoyEnCampo(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * El alta de un conteo vive en un componente de cliente para poder pintar el error que devuelve
 * la accion. Antes era un <form action={...}> directo y cualquier fallo -por ejemplo una fecha
 * dentro de un periodo cerrado- mandaba la pantalla a "This page couldn't load".
 */
export default function NuevoConteoForm({ almacenes }: { almacenes: AlmacenParaCapturar[] }) {
  const [state, formAction, pending] = useActionState(createInventoryCount, inicial);

  return (
    <form
      action={formAction}
      className="space-y-2 rounded-xl border border-neutral-200 bg-white p-4 shadow-sm"
    >
      <div className="flex items-end gap-3">
        <div className="space-y-1">
          <label htmlFor="date" className="text-sm font-medium text-neutral-700">
            Fecha del conteo
          </label>
          <input
            id="date"
            name="date"
            type="date"
            required
            defaultValue={hoyEnCampo()}
            className="rounded-md border border-neutral-200 px-3 py-2 text-sm"
          />
        </div>
        <SelectorDeAlmacen almacenes={almacenes} className="min-w-44" />
        <button
          type="submit"
          disabled={pending}
          className="rounded-md bg-neutral-900 px-3.5 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-neutral-800 disabled:opacity-50"
        >
          {pending ? "Creando..." : "Nuevo conteo"}
        </button>
      </div>
      {state?.error && <p className="text-sm text-red-600">{state.error}</p>}
    </form>
  );
}
