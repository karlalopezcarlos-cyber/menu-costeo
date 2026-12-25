"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  refrescarHoy,
  refrescarSiHaceFalta,
} from "../settings/punto-de-venta/analytics-actions";

/**
 * De cuando son las ventas de hoy que se estan mirando, y como ponerlas al minuto.
 *
 * Lleva el sello a la vista a proposito. Un numero del dia corriendo sin hora es peor que no
 * tenerlo: se lee como "ahorita" aunque sea de hace cuatro horas, y nadie tiene forma de
 * saberlo. Con la hora, quien lo mira decide si le sirve.
 *
 * Al abrir la pantalla se refresca solo si lo que hay ya esta viejo. Es bajo demanda --si nadie
 * mira, no se le toca la puerta al portal-- pero sin depender de que alguien se acuerde.
 */
export default function VentasDeHoy({
  bajadoEn,
  platillos,
}: {
  /** Hora de la ultima bajada, ya formateada en el servidor. Null si no hay nada de hoy. */
  bajadoEn: string | null;
  platillos: number;
}) {
  const router = useRouter();
  const yaLoIntente = useRef(false);
  const [trabajando, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [auto, setAuto] = useState(false);

  useEffect(() => {
    if (yaLoIntente.current) return;
    yaLoIntente.current = true;
    start(async () => {
      const r = await refrescarSiHaceFalta();
      if (r.actualizado) {
        setAuto(true);
        router.refresh();
      }
    });
  }, [router]);

  function aMano() {
    setError(null);
    start(async () => {
      const r = await refrescarHoy();
      if (r.error) setError(r.error);
      else router.refresh();
    });
  }

  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
      <span className="inline-flex items-center gap-1.5 rounded-full bg-neutral-100 px-2.5 py-1 text-neutral-600">
        <span
          className={`h-1.5 w-1.5 rounded-full ${bajadoEn ? "bg-emerald-500" : "bg-neutral-300"}`}
          aria-hidden
        />
        {bajadoEn ? (
          <>
            Ventas de hoy al <strong className="font-semibold text-neutral-800">{bajadoEn}</strong>
            {platillos > 0 && ` · ${platillos.toLocaleString("es-MX")} platillos`}
          </>
        ) : (
          "Todavia no se han traido las ventas de hoy"
        )}
      </span>
      <button
        type="button"
        onClick={aMano}
        disabled={trabajando}
        className="text-neutral-500 underline underline-offset-2 hover:text-neutral-800 disabled:opacity-50"
      >
        {trabajando ? "Trayendo..." : "Traer ahora"}
      </button>
      {auto && !trabajando && <span className="text-emerald-700">Recien actualizado.</span>}
      {error && <span className="text-red-600">{error}</span>}
    </div>
  );
}
