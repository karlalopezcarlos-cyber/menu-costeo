"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import BotonDeEnvio from "@/app/(app)/_components/BotonDeEnvio";
import { corregir, publicar } from "./actions";

type Estado = { error?: string; ok?: true } | null;

/**
 * El formulario de publicar y el de corregir, que son el mismo con otro boton.
 *
 * El error se DEVUELVE y se pinta aqui; no se avienta. En produccion Next se come el mensaje
 * de cualquier error lanzado desde una accion de servidor y la persona ve una pantalla en
 * blanco (ver app/(app)/_components/AvisoDeError.tsx).
 */
export default function FormularioDeAviso({
  aviso,
  onListo,
}: {
  /** Con aviso corrige ese; sin aviso publica uno nuevo. */
  aviso?: { id: string; titulo: string; cuerpo: string };
  onListo?: () => void;
}) {
  const [estado, accion] = useActionState<Estado, FormData>(
    aviso ? corregir : publicar,
    null,
  );
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (!estado?.ok) return;
    if (!aviso) formRef.current?.reset();
    onListo?.();
  }, [estado, aviso, onListo]);

  return (
    <form ref={formRef} action={accion} className="space-y-3">
      {aviso && <input type="hidden" name="id" value={aviso.id} />}
      <div>
        <label htmlFor={`titulo-${aviso?.id ?? "nuevo"}`} className="block text-sm font-medium text-neutral-700">
          Titulo
        </label>
        <input
          id={`titulo-${aviso?.id ?? "nuevo"}`}
          name="titulo"
          defaultValue={aviso?.titulo}
          required
          maxLength={120}
          placeholder="Ej. Manana llega el pedido a las 7"
          className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm shadow-xs focus:border-neutral-400 focus:outline-none"
        />
      </div>
      <div>
        <label htmlFor={`cuerpo-${aviso?.id ?? "nuevo"}`} className="block text-sm font-medium text-neutral-700">
          Aviso
        </label>
        <textarea
          id={`cuerpo-${aviso?.id ?? "nuevo"}`}
          name="cuerpo"
          defaultValue={aviso?.cuerpo}
          required
          rows={5}
          maxLength={4000}
          placeholder="Lo que tiene que saber la gente de esta sucursal."
          className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm shadow-xs focus:border-neutral-400 focus:outline-none"
        />
      </div>
      {estado?.error && (
        <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {estado.error}
        </p>
      )}
      <div className="flex items-center gap-3">
        <BotonDeEnvio trabajando={aviso ? "Guardando..." : "Publicando..."}>
          {aviso ? "Guardar cambios" : "Publicar en el tablero"}
        </BotonDeEnvio>
        {onListo && (
          <button
            type="button"
            onClick={onListo}
            className="text-sm font-medium text-neutral-500 hover:text-neutral-800"
          >
            Cancelar
          </button>
        )}
      </div>
    </form>
  );
}

/** El formulario de publicar, escondido detras de un boton para no ocupar el tablero entero. */
export function PublicarAviso() {
  const [abierto, setAbierto] = useState(false);

  if (!abierto) {
    return (
      <button
        type="button"
        onClick={() => setAbierto(true)}
        className="rounded-md bg-neutral-900 px-3.5 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-neutral-800"
      >
        Escribir un aviso
      </button>
    );
  }

  return (
    <div className="rounded-xl border border-neutral-200 bg-white p-4 shadow-sm">
      <h2 className="mb-3 text-sm font-semibold text-neutral-900">Nuevo aviso</h2>
      <FormularioDeAviso onListo={() => setAbierto(false)} />
    </div>
  );
}
