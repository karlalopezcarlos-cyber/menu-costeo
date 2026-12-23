"use client";

import { useState } from "react";
import BotonDeEnvio from "@/app/(app)/_components/BotonDeEnvio";
import { useAvisoDeError } from "@/app/(app)/_components/AvisoDeError";
import type { AvisoDelTablero } from "@/lib/avisos/tablero";
import FormularioDeAviso from "./FormularioDeAviso";
import { enterado, regresar, retirar } from "./actions";

function cuando(fecha: Date): string {
  return new Date(fecha).toLocaleString("es-MX", {
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * Un aviso del tablero.
 *
 * El "visto" se cuenta solo; el "enterado" es un boton. Son dos cosas distintas y la tarjeta
 * las ensena por separado a proposito: que a alguien le haya aparecido en la pantalla no es lo
 * mismo que decir que ya lo sabe, y el dia que haya un reclamo esa diferencia es todo.
 */
export default function TarjetaDeAviso({
  aviso,
  puedePublicar,
}: {
  aviso: AvisoDelTablero;
  puedePublicar: boolean;
}) {
  const [editando, setEditando] = useState(false);
  const [verQuien, setVerQuien] = useState(false);
  const { avisar, aviso: avisoDeError } = useAvisoDeError();

  async function conError(accion: (fd: FormData) => Promise<{ error?: string }>, fd: FormData) {
    const r = await accion(fd);
    if (r?.error) avisar(r.error);
  }

  return (
    <article
      className={`rounded-xl border bg-white p-5 shadow-sm ${
        aviso.loVi ? "border-neutral-200" : "border-brand-300 ring-1 ring-brand-100"
      }`}
    >
      {avisoDeError}

      {editando ? (
        <FormularioDeAviso
          aviso={{ id: aviso.id, titulo: aviso.titulo, cuerpo: aviso.cuerpo }}
          onListo={() => setEditando(false)}
        />
      ) : (
        <>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-neutral-900">{aviso.titulo}</h2>
              <p className="mt-0.5 text-xs text-neutral-500">
                {aviso.autor} · {cuando(aviso.publicado)}
                {aviso.editado && <span> · editado</span>}
                {aviso.archivado && <span> · retirado del tablero</span>}
              </p>
            </div>
            {!aviso.loVi && !aviso.archivado && (
              <span className="rounded-md bg-brand-50 px-2 py-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-brand-700">
                Nuevo
              </span>
            )}
          </div>

          {/* whitespace-pre-line para que los renglones que escribio la persona se respeten. */}
          <p className="mt-3 whitespace-pre-line text-sm leading-relaxed text-neutral-700">
            {aviso.cuerpo}
          </p>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-neutral-100 pt-3">
            <p className="text-xs text-neutral-500">
              Visto por {aviso.vistos} de {aviso.destinatarios} ·{" "}
              <b className="font-semibold text-neutral-700">{aviso.enterados} enterados</b>
              {puedePublicar && aviso.destinatarios > 0 && (
                <button
                  type="button"
                  onClick={() => setVerQuien((v) => !v)}
                  className="ml-2 font-medium text-brand-600 hover:underline"
                >
                  {verQuien ? "ocultar" : "ver quien"}
                </button>
              )}
            </p>

            <div className="flex items-center gap-3">
              {aviso.meDiPorEnterado ? (
                <span className="inline-flex items-center gap-1.5 text-sm font-medium text-green-700">
                  <svg viewBox="0 0 20 20" fill="currentColor" className="h-4 w-4" aria-hidden="true">
                    <path
                      fillRule="evenodd"
                      d="M16.7 5.3a1 1 0 0 1 0 1.4l-7.5 7.5a1 1 0 0 1-1.4 0L3.3 9.7a1 1 0 1 1 1.4-1.4l3.8 3.8 6.8-6.8a1 1 0 0 1 1.4 0Z"
                      clipRule="evenodd"
                    />
                  </svg>
                  Te diste por enterado
                </span>
              ) : (
                !aviso.archivado && (
                  <form action={(fd) => conError(enterado, fd)}>
                    <input type="hidden" name="id" value={aviso.id} />
                    <BotonDeEnvio
                      trabajando="Guardando..."
                      className="rounded-md border border-green-300 bg-green-50 px-3.5 py-2 text-sm font-medium text-green-800 shadow-xs transition-colors hover:bg-green-100 disabled:opacity-60"
                    >
                      Enterado
                    </BotonDeEnvio>
                  </form>
                )
              )}

              {puedePublicar && (
                <>
                  <button
                    type="button"
                    onClick={() => setEditando(true)}
                    className="text-sm font-medium text-neutral-500 hover:text-neutral-800"
                  >
                    Editar
                  </button>
                  <form action={(fd) => conError(aviso.archivado ? regresar : retirar, fd)}>
                    <input type="hidden" name="id" value={aviso.id} />
                    <button
                      type="submit"
                      className="text-sm font-medium text-neutral-500 hover:text-neutral-800"
                    >
                      {aviso.archivado ? "Regresar al tablero" : "Retirar"}
                    </button>
                  </form>
                </>
              )}
            </div>
          </div>

          {verQuien && puedePublicar && (
            <div className="mt-3 grid gap-3 rounded-lg bg-neutral-50 p-3 text-xs text-neutral-600 sm:grid-cols-2">
              <div>
                <p className="font-semibold text-neutral-700">Se dieron por enterados</p>
                {aviso.lecturas.filter((l) => l.enterado).length === 0 ? (
                  <p className="mt-1 text-neutral-500">Todavia nadie.</p>
                ) : (
                  <ul className="mt-1 space-y-0.5">
                    {aviso.lecturas
                      .filter((l) => l.enterado)
                      .map((l) => (
                        <li key={l.userId}>
                          {l.nombre} <span className="text-neutral-400">{cuando(l.enterado!)}</span>
                        </li>
                      ))}
                  </ul>
                )}
              </div>
              <div>
                <p className="font-semibold text-neutral-700">Faltan</p>
                {aviso.faltan.length === 0 ? (
                  <p className="mt-1 text-neutral-500">Nadie: toda la sucursal se dio por enterada.</p>
                ) : (
                  <ul className="mt-1 space-y-0.5">
                    {aviso.faltan.map((n) => (
                      <li key={n}>{n}</li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </article>
  );
}
