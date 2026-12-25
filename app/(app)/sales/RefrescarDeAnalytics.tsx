"use client";

import { useState, useTransition } from "react";
import { refrescarHoy } from "../settings/punto-de-venta/analytics-actions";

/**
 * Traer lo que va del dia desde Soft Restaurant, aqui donde se analiza.
 *
 * El dia corriendo se baja provisional: sirve para ver como va, no para costear. Lo cerrado
 * entra solo al abrir Fondo, asi que este boton es nada mas para "y ahorita, como vamos".
 */
export default function RefrescarDeAnalytics() {
  const [mensaje, setMensaje] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [trabajando, start] = useTransition();

  function refrescar() {
    setMensaje(null);
    setError(null);
    start(async () => {
      const r = await refrescarHoy();
      if (r.error) setError(r.error);
      else setMensaje(r.aviso ?? "Listo.");
    });
  }

  return (
    <div className="relative">
      <button
        type="button"
        onClick={refrescar}
        disabled={trabajando}
        title="Traer de Soft Restaurant lo que va del dia de hoy"
        className="rounded-md border border-neutral-200 bg-white px-3.5 py-2 text-sm font-medium text-neutral-700 shadow-xs transition-colors hover:border-neutral-300 hover:bg-neutral-50 disabled:opacity-50"
      >
        {trabajando ? "Trayendo..." : "Traer las de hoy"}
      </button>
      {(mensaje || error) && (
        <p
          className={`absolute right-0 top-full z-10 mt-1 w-72 rounded-lg border bg-white p-2 text-xs shadow-sm ${
            error ? "border-red-200 text-red-700" : "border-emerald-200 text-emerald-800"
          }`}
        >
          {error ?? mensaje}
        </p>
      )}
    </div>
  );
}
