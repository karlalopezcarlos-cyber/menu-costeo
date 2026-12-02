"use client";

import { useActionState } from "react";
import { conectarPersonaANegocio } from "./actions";

const estadoInicial: { error?: string; ok?: string } = {};

/**
 * Dar acceso a este negocio a alguien que ya tiene cuenta en otro.
 *
 * Es la unica puerta para el acceso cruzado entre socios, y existe para que nadie tenga que
 * inventarse un segundo correo. Deliberadamente NO crea cuentas: si la persona no existe, se da
 * de alta desde su propio negocio y despues se conecta aqui.
 */
export default function ConectarPersonaForm({ organizationId }: { organizationId: string }) {
  const accion = conectarPersonaANegocio.bind(null, organizationId);
  const [state, formAction, pending] = useActionState(accion, estadoInicial);

  return (
    <form
      action={formAction}
      className="space-y-3 rounded-xl border border-neutral-200 bg-white p-4 shadow-sm"
    >
      <div>
        <h2 className="text-sm font-semibold text-neutral-900">
          Conectar a alguien que ya tiene cuenta
        </h2>
        <p className="mt-1 text-sm text-neutral-500">
          Para los socios que son duenos de un restaurante y trabajan en otro. Entran con el mismo
          correo y cambian de negocio desde la barra de arriba, sin una segunda contrasena.
        </p>
      </div>

      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-[18rem] flex-1 space-y-1">
          <label htmlFor="email-conectar" className="text-xs font-medium text-neutral-500">
            Correo de la persona
          </label>
          <input
            id="email-conectar"
            name="email"
            type="email"
            required
            autoComplete="off"
            placeholder="la.persona@correo.com"
            className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm outline-none focus:border-neutral-400"
          />
        </div>
        <button
          type="submit"
          disabled={pending}
          className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-neutral-800 disabled:opacity-50"
        >
          {pending ? "Conectando..." : "Conectar"}
        </button>
      </div>

      {/* Esto va antes del boton y no en un aviso despues, porque despues ya es tarde. */}
      <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
        El papel de cada persona es uno solo y vale en todos sus negocios: si conectas aqui a
        alguien que es dueno en otro lado, queda como dueno tambien de este.
      </p>

      {state?.error && (
        <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {state.error}
        </p>
      )}
      {state?.ok && (
        <p className="rounded-md border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-800">
          {state.ok}
        </p>
      )}
    </form>
  );
}
