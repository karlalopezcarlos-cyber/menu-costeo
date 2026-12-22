"use client";

import { useActionState, useState } from "react";
import { cerrarPeriodo, reabrirPeriodo, type CierreState } from "./cierre-actions";

const inicial: CierreState = {};

/**
 * El boton de cierre, junto al Estado de Resultados.
 *
 * Se pinta siempre que la sucursal tenga un candado, aunque quien mira no pueda cerrar: saber
 * hasta donde estan congeladas las cifras le sirve a cualquiera que lea el reporte. Los botones
 * si dependen del permiso.
 */
export default function CierreDePeriodo({
  puedeCerrar,
  candadoLabel,
  cerradoPor,
  sugerencia,
}: {
  puedeCerrar: boolean;
  /** Hasta que dia esta cerrada la sucursal, ya formateado, o null si no tiene candado. */
  candadoLabel: string | null;
  /** Quien lo cerro y cuando, en una linea, o null. */
  cerradoPor: string | null;
  /** La fecha que se propone al abrir el formulario: el cierre del periodo que se esta viendo. */
  sugerencia: string;
}) {
  const [abierto, setAbierto] = useState(false);
  const [reabriendo, setReabriendo] = useState(false);
  const [estadoCierre, accionCerrar, cerrando] = useActionState(cerrarPeriodo, inicial);
  const [estadoReapertura, accionReabrir, reabriendoAhora] = useActionState(reabrirPeriodo, inicial);

  const mensaje = estadoCierre.ok ?? estadoReapertura.ok;
  const error = estadoCierre.error ?? estadoReapertura.error;

  return (
    <div className="rounded-xl border border-neutral-200 bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-neutral-900">
            {candadoLabel ? `Cerrado hasta el ${candadoLabel}` : "Esta sucursal no tiene periodos cerrados"}
          </p>
          <p className="mt-1 max-w-xl text-xs text-neutral-500">
            {candadoLabel
              ? "Nada con fecha de ese dia o anterior se puede capturar, corregir ni borrar, y el recosteo por rendimiento tampoco lo toca. Asi el reporte de un periodo ya leido no vuelve a cambiar."
              : "Al cerrar, nada con fecha dentro de lo cerrado se puede capturar, corregir ni borrar. Es lo que evita que una compra que se teclea hoy mueva el costo de un mes que ya se reviso."}
          </p>
          {cerradoPor && <p className="mt-1 text-xs text-neutral-400">{cerradoPor}</p>}
        </div>

        {puedeCerrar && (
          <div className="flex shrink-0 items-center gap-2">
            {candadoLabel && (
              <button
                type="button"
                onClick={() => {
                  setReabriendo((v) => !v);
                  setAbierto(false);
                }}
                className="rounded-md border border-neutral-200 bg-white px-3 py-1.5 text-xs font-medium text-neutral-600 transition-colors hover:border-neutral-300 hover:bg-neutral-50"
              >
                Reabrir
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setAbierto((v) => !v);
                setReabriendo(false);
              }}
              className="rounded-md bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-neutral-800"
            >
              Cerrar periodo
            </button>
          </div>
        )}
      </div>

      {puedeCerrar && abierto && (
        <form action={accionCerrar} className="mt-4 space-y-3 border-t border-neutral-100 pt-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1">
              <label htmlFor="hasta" className="block text-xs font-medium text-neutral-700">
                Cerrar hasta el dia
              </label>
              <input
                id="hasta"
                name="hasta"
                type="date"
                required
                defaultValue={sugerencia}
                className="rounded-md border border-neutral-200 px-3 py-2 text-sm"
              />
            </div>
            <div className="min-w-55 flex-1 space-y-1">
              <label htmlFor="comentario" className="block text-xs font-medium text-neutral-700">
                Nota (opcional)
              </label>
              <input
                id="comentario"
                name="comentario"
                type="text"
                placeholder="Ej. cierre de diciembre, ya revisado con el contador"
                className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
              />
            </div>
            <button
              type="submit"
              disabled={cerrando}
              className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-neutral-800 disabled:opacity-50"
            >
              {cerrando ? "Cerrando..." : "Cerrar"}
            </button>
          </div>
          <p className="text-xs text-neutral-400">
            Ese dia queda cerrado tambien: lo primero que se va a poder capturar es el dia
            siguiente. Se puede reabrir despues, dejando escrito por que.
          </p>
        </form>
      )}

      {puedeCerrar && reabriendo && (
        <form action={accionReabrir} className="mt-4 space-y-3 border-t border-neutral-100 pt-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-55 flex-1 space-y-1">
              <label htmlFor="motivo" className="block text-xs font-medium text-neutral-700">
                Por que se reabre
              </label>
              <input
                id="motivo"
                name="motivo"
                type="text"
                required
                placeholder="Ej. falto capturar la factura de PROHYGIENE"
                className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
              />
            </div>
            <button
              type="submit"
              disabled={reabriendoAhora}
              className="rounded-md border border-neutral-300 bg-white px-4 py-2 text-sm font-medium text-neutral-700 transition-colors hover:bg-neutral-50 disabled:opacity-50"
            >
              {reabriendoAhora ? "Reabriendo..." : "Reabrir"}
            </button>
          </div>
          <p className="text-xs text-neutral-400">
            Queda guardado con tu nombre y la hora. Si habia un cierre anterior, la sucursal se
            queda cerrada hasta esa otra fecha.
          </p>
        </form>
      )}

      {mensaje && <p className="mt-3 text-xs font-medium text-emerald-700">{mensaje}</p>}
      {error && <p className="mt-3 text-xs font-medium text-red-600">{error}</p>}
    </div>
  );
}
