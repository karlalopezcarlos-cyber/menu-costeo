"use client";

import { useActionState, useEffect, useRef } from "react";
import { cambiarContrasenaDeUsuario } from "./actions";

const inicial: { error?: string; ok?: boolean } = {};

/**
 * Le pone una contrasena nueva a alguien del equipo.
 *
 * Se abre dentro del renglon de esa persona, con su nombre a la vista, porque el error que de
 * verdad pasa no es teclear mal la contrasena: es cambiarsela a quien no era.
 */
export default function ContrasenaDeUsuarioForm({
  userId,
  nombre,
  onListo,
}: {
  userId: string;
  nombre: string;
  onListo: () => void;
}) {
  const action = cambiarContrasenaDeUsuario.bind(null, userId);
  const [state, formAction, pending] = useActionState(action, inicial);
  const primerCampo = useRef<HTMLInputElement>(null);

  useEffect(() => {
    primerCampo.current?.focus();
  }, []);

  return (
    <form action={formAction} className="rounded-lg border border-neutral-200 bg-neutral-50 p-3">
      <p className="text-xs font-semibold text-neutral-900">
        Contrasena nueva para {nombre}
      </p>

      <div className="mt-2 flex flex-wrap items-end gap-2">
        <div className="space-y-1">
          <label
            htmlFor={`password-${userId}`}
            className="block text-[11px] font-medium text-neutral-600"
          >
            Contrasena
          </label>
          <input
            ref={primerCampo}
            id={`password-${userId}`}
            name="password"
            type="password"
            required
            minLength={8}
            autoComplete="new-password"
            className="w-48 rounded-md border border-neutral-200 bg-white px-3 py-2 text-sm"
          />
        </div>
        <div className="space-y-1">
          <label
            htmlFor={`passwordConfirm-${userId}`}
            className="block text-[11px] font-medium text-neutral-600"
          >
            Repitela
          </label>
          <input
            id={`passwordConfirm-${userId}`}
            name="passwordConfirm"
            type="password"
            required
            minLength={8}
            autoComplete="new-password"
            className="w-48 rounded-md border border-neutral-200 bg-white px-3 py-2 text-sm"
          />
        </div>

        <button
          type="submit"
          disabled={pending}
          className="rounded-md bg-neutral-900 px-3 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-neutral-800 disabled:opacity-50"
        >
          {pending ? "Guardando..." : "Cambiar"}
        </button>
        <button
          type="button"
          onClick={onListo}
          className="px-1 py-2 text-sm text-neutral-500 hover:underline"
        >
          Cancelar
        </button>
      </div>

      {state.error && <p className="mt-2 text-sm text-red-600">{state.error}</p>}
      {state.ok && !pending && (
        <p className="mt-2 text-sm text-emerald-700">
          Listo. Dile la contrasena nueva a {nombre}: no hay forma de volver a verla desde aqui.
        </p>
      )}

      <p className="mt-2 text-[11px] text-neutral-400">
        Minimo 8 caracteres. No pide la anterior: el caso real es que se le olvido.
      </p>
    </form>
  );
}
