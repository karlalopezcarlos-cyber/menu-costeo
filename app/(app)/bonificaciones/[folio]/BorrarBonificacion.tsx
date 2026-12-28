"use client";

import { useState, useTransition } from "react";
import { deleteBonificacion } from "./actions";
import { formatBonificacionFolio } from "@/lib/bonificaciones/folio";
import { formatMoney } from "@/lib/format";

/**
 * Borrar la bonificacion completa.
 *
 * El aviso dice lo que de verdad pasa --esa mercancia deja de sumar al inventario-- y no un
 * "se va a eliminar el registro": lo segundo suena administrativo y esto mueve existencia. Lo
 * que NO se borra es la bitacora, y por eso el aviso lo promete: el folio sigue abriendo y
 * sigue diciendo quien la borro.
 */
export default function BorrarBonificacion({
  folio,
  cuantos,
  total,
}: {
  folio: number;
  cuantos: number;
  total: number;
}) {
  const [borrando, startBorrado] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function borrar() {
    const aviso =
      `Borrar ${formatBonificacionFolio(folio)} completa?\n\n` +
      `${cuantos} ${cuantos === 1 ? "producto" : "productos"} por ${formatMoney(total)} van a ` +
      `dejar de sumar al inventario.\n\n` +
      `La bitacora se conserva: va a quedar quien la borro y cuando.`;
    if (!window.confirm(aviso)) return;

    setError(null);
    startBorrado(async () => {
      const resultado = await deleteBonificacion(folio);
      if (resultado?.error) setError(resultado.error);
    });
  }

  return (
    <div className="space-y-2 text-right">
      <button
        type="button"
        onClick={borrar}
        disabled={borrando}
        className="rounded-md border border-neutral-200 bg-white px-3 py-2 text-sm font-medium text-neutral-600 transition-colors hover:border-red-200 hover:bg-red-50 hover:text-red-600 disabled:opacity-60"
      >
        {borrando ? "Borrando..." : "Borrar bonificacion"}
      </button>
      {error && (
        <p className="max-w-sm rounded-md border border-red-200 bg-red-50 px-3 py-2 text-left text-sm text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}
