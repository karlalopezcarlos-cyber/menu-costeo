"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { renameOrganization } from "./actions";

/**
 * El nombre del cliente, y la forma de corregirlo.
 *
 * Hasta ahora el nombre solo se podia poner al dar de alta el cliente y nunca mas: un dedazo o un
 * cambio de razon social se quedaba ahi para siempre, visible en el selector de negocios de los
 * socios. Se edita en linea, en la misma celda, para no mandar a nadie a otra pantalla por un
 * cambio de dos letras.
 */
export default function OrganizationNameCell({
  organizationId,
  name,
}: {
  organizationId: string;
  name: string;
}) {
  const [editando, setEditando] = useState(false);
  const [valor, setValor] = useState(name);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function abrir() {
    setValor(name);
    setError(null);
    setEditando(true);
  }

  function guardar() {
    setError(null);
    if (valor.trim() === name) {
      setEditando(false);
      return;
    }
    startTransition(async () => {
      const r = await renameOrganization(organizationId, valor);
      if (r?.error) {
        setError(r.error);
        return;
      }
      setEditando(false);
    });
  }

  if (!editando) {
    return (
      <div className="group flex items-center gap-2">
        <Link href={`/admin/organizations/${organizationId}`} className="text-neutral-900 hover:underline">
          {name}
        </Link>
        <button
          type="button"
          onClick={abrir}
          className="text-xs text-neutral-300 opacity-0 transition-opacity hover:text-neutral-900 group-hover:opacity-100"
        >
          Renombrar
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        <input
          autoFocus
          value={valor}
          onChange={(e) => setValor(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") guardar();
            if (e.key === "Escape") setEditando(false);
          }}
          disabled={pending}
          className="w-56 rounded-md border border-neutral-300 px-2 py-1 text-sm text-neutral-900 focus:border-neutral-900 focus:outline-none disabled:opacity-50"
        />
        <button
          type="button"
          onClick={guardar}
          disabled={pending}
          className="text-xs font-medium text-neutral-900 hover:underline disabled:opacity-50"
        >
          {pending ? "Guardando..." : "Guardar"}
        </button>
        <button
          type="button"
          onClick={() => setEditando(false)}
          disabled={pending}
          className="text-xs text-neutral-400 hover:text-neutral-900 disabled:opacity-50"
        >
          Cancelar
        </button>
      </div>
      {error && <p className="text-xs text-red-600">{error}</p>}
    </div>
  );
}
