"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import Girando from "./Girando";
import { setActiveSucursal } from "../actions";

export default function SucursalSwitcher({
  sucursales,
  activeId,
}: {
  sucursales: { id: string; name: string }[];
  activeId: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  function handleChange(sucursalId: string) {
    startTransition(async () => {
      await setActiveSucursal(sucursalId);
      router.refresh();
    });
  }

  return (
    <div className="flex items-center gap-1.5">
      <select
        value={activeId}
        disabled={pending}
        onChange={(e) => handleChange(e.target.value)}
        className="rounded-md border border-neutral-200 bg-white px-3 py-1.5 text-sm font-medium text-neutral-700 shadow-xs transition-colors hover:border-neutral-300 disabled:opacity-60"
      >
        {sucursales.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
      {/* El hueco se reserva siempre, aunque este vacio: si apareciera y desapareciera, la
          barra entera brincaria cada vez que cambias de sucursal. */}
      <span className="flex w-4 justify-center text-neutral-400" role="status">
        {pending && <Girando />}
        <span className="sr-only">{pending ? "Cambiando de sucursal" : ""}</span>
      </span>
    </div>
  );
}
