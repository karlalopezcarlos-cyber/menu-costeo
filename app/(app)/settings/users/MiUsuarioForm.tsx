"use client";

import { useActionState } from "react";
import { actualizarMiUsuario } from "./actions";

const inicial: { error?: string; ok?: boolean } = {};

/**
 * El usuario con el que entra la duena de la cuenta.
 *
 * La tabla de abajo no deja editar al dueno a proposito: ahi se reparten paneles y permisos, y
 * el dueno los tiene todos. Pero es quien mas veces al dia teclea su correo, asi que su usuario
 * se captura aqui, en un formulario que no toca ninguna otra cosa.
 */
export default function MiUsuarioForm({
  email,
  username,
}: {
  email: string;
  username: string | null;
}) {
  const [state, formAction, pending] = useActionState(actualizarMiUsuario, inicial);

  return (
    <form action={formAction} className="rounded-xl border border-neutral-200 bg-white p-4 shadow-sm">
      <p className="text-sm font-semibold text-neutral-900">Tu usuario para entrar</p>
      <p className="mt-1 text-xs text-neutral-500">
        Entras con <strong className="font-medium text-neutral-700">{email}</strong>. Si pones un
        usuario aqui, tambien podras entrar con el, con la misma contrasena.
      </p>

      <div className="mt-3 flex flex-wrap items-end gap-2">
        <div className="space-y-1">
          <label htmlFor="miUsuario" className="text-xs font-medium text-neutral-700">
            Usuario
          </label>
          <input
            id="miUsuario"
            name="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            placeholder="karla"
            defaultValue={username ?? ""}
            className="w-56 rounded-md border border-neutral-200 px-3 py-2 text-sm"
          />
        </div>
        <button
          type="submit"
          disabled={pending}
          className="rounded-md border border-neutral-200 bg-white px-3 py-2 text-sm font-medium text-neutral-700 shadow-xs transition-colors hover:border-neutral-300 hover:bg-neutral-50 disabled:opacity-50"
        >
          {pending ? "Guardando..." : "Guardar"}
        </button>
        {state.error && <p className="text-sm text-red-600">{state.error}</p>}
        {state.ok && !pending && <p className="text-sm text-emerald-700">Guardado.</p>}
      </div>

      <p className="mt-2 text-xs text-neutral-400">
        Letras sin acento, numeros, punto, guion y guion bajo. Sin arroba: eso es un correo.
        Dejalo en blanco para entrar solo con tu correo.
      </p>
    </form>
  );
}
