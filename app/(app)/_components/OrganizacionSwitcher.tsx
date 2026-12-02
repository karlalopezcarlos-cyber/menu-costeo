"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { setActiveOrganizacion } from "../actions";

/**
 * Cambiar de negocio.
 *
 * Mismo molde que SucursalSwitcher, un piso mas arriba: solo aparece para quien entra a mas de
 * uno, y como el cambio se guarda en una cookie que lee el servidor, basta con refrescar el arbol
 * para que toda la pantalla se vuelva a pintar con los datos del negocio nuevo.
 *
 * Se distingue del de sucursal con un punto y letra mas marcada, porque los dos son <select> uno
 * junto al otro y equivocarse de cual es cual seria facil.
 */
export default function OrganizacionSwitcher({
  organizaciones,
  activeId,
}: {
  organizaciones: { id: string; name: string }[];
  activeId: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  function handleChange(organizationId: string) {
    startTransition(async () => {
      await setActiveOrganizacion(organizationId);
      router.refresh();
    });
  }

  return (
    <div className="flex items-center gap-2">
      <span
        aria-hidden
        className="hidden h-1.5 w-1.5 rounded-full bg-brand-500 sm:block"
      />
      <select
        aria-label="Negocio"
        value={activeId}
        disabled={pending}
        onChange={(e) => handleChange(e.target.value)}
        className="rounded-md border border-neutral-200 bg-white px-3 py-1.5 text-sm font-semibold text-neutral-800 shadow-xs transition-colors hover:border-neutral-300 disabled:opacity-60"
      >
        {organizaciones.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
    </div>
  );
}
