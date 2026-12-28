"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { updateBonificacionHeader } from "./actions";
import { formatBonificacionFolio } from "@/lib/bonificaciones/folio";

/**
 * Los datos que son del DOCUMENTO y no de un renglon: fecha, proveedor y folio del papel.
 *
 * Se editan juntos y se guardan en todos los renglones del folio, porque eso es lo que son: si
 * dos renglones del mismo papel pudieran tener fechas distintas, el folio dejaria de identificar
 * un documento y el kardex mostraria la misma nota en dos dias.
 */
export default function EncabezadoDeBonificacion({
  folio,
  date,
  supplierId,
  invoiceFolio,
  suppliers,
}: {
  folio: number;
  date: string;
  supplierId: string;
  invoiceFolio: string;
  suppliers: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [guardando, startGuardado] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [guardado, setGuardado] = useState(false);

  function guardar(formData: FormData) {
    setError(null);
    setGuardado(false);
    startGuardado(async () => {
      const resultado = await updateBonificacionHeader(folio, formData);
      if (resultado?.error) setError(resultado.error);
      else {
        setGuardado(true);
        router.refresh();
      }
    });
  }

  return (
    <form
      action={guardar}
      className="grid gap-4 rounded-xl border border-neutral-200 bg-white p-4 shadow-sm sm:grid-cols-2 lg:grid-cols-4"
    >
      <div className="space-y-1">
        <label htmlFor="date" className="text-sm font-medium text-neutral-700">
          Fecha
        </label>
        <input
          id="date"
          name="date"
          type="date"
          required
          defaultValue={date}
          className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
        />
      </div>

      <div className="space-y-1">
        <label htmlFor="supplierId" className="text-sm font-medium text-neutral-700">
          Proveedor
        </label>
        <select
          id="supplierId"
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
        <label htmlFor="invoiceFolio" className="text-sm font-medium text-neutral-700">
          Folio del papel
        </label>
        <input
          id="invoiceFolio"
          name="invoiceFolio"
          type="text"
          defaultValue={invoiceFolio}
          placeholder={formatBonificacionFolio(folio)}
          className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
        />
      </div>

      <div className="flex items-end gap-3">
        <button
          type="submit"
          disabled={guardando}
          className="rounded-md bg-neutral-900 px-3.5 py-2 text-sm font-medium text-white shadow-xs transition-colors hover:bg-neutral-800 disabled:opacity-60"
        >
          {guardando ? "Guardando..." : "Guardar datos"}
        </button>
        {guardado && !guardando && <span className="text-sm text-emerald-600">Guardado</span>}
      </div>

      {error && (
        <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 sm:col-span-2 lg:col-span-4">
          {error}
        </p>
      )}
    </form>
  );
}
