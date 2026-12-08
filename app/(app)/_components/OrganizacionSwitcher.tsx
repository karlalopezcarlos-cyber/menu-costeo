"use client";

import { useTransition } from "react";
import Girando from "./Girando";
import { setActiveOrganizacion } from "../actions";

/**
 * Cambiar de negocio.
 *
 * Mismo molde que SucursalSwitcher, un piso mas arriba: solo aparece para quien entra a mas de
 * uno, y el cambio se guarda en una cookie que lee el servidor.
 *
 * A diferencia del de sucursal, aqui NO se refresca el arbol: se sale al inicio con una carga
 * completa. Por dos razones. La pantalla donde estabas suele ser de algo que en el negocio nuevo
 * no existe -una receta, una compra, un folio son de un restaurante, no del sistema- y refrescar
 * ahi deja una pagina rota o, peor, a medias. Y una carga completa tira de paso lo que el
 * navegador tenga guardado de las demas pantallas del negocio anterior, que es justo lo que no
 * queremos que se mezcle.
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
  const [pending, startTransition] = useTransition();

  function handleChange(organizationId: string) {
    startTransition(async () => {
      await setActiveOrganizacion(organizationId);
      window.location.assign("/");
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
      {/* Aqui la rueda se queda girando hasta que carga la otra pantalla completa, que es lo
          que de verdad tarda: cambiar de negocio recarga todo, no refresca el arbol. */}
      <span className="flex w-4 justify-center text-neutral-400" role="status">
        {pending && <Girando />}
        <span className="sr-only">{pending ? "Cambiando de negocio" : ""}</span>
      </span>
    </div>
  );
}
