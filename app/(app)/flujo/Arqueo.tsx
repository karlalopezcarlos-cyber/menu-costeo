"use client";

import { useActionState, useState } from "react";
import { formatMoney } from "@/lib/format";
import Girando from "../_components/Girando";
import { guardarArqueo, type ArqueoState } from "./actions";

/**
 * El arqueo de una cuenta: lo que se conto, contra lo que Fondo dice que deberia haber.
 *
 * Cada cuenta guarda por separado, en cuanto sales del campo. Un solo boton "guardar todo"
 * seria mas simple de programar y peor de usar: el arqueo se captura cuenta por cuenta,
 * mientras alguien cuenta billetes, y perder las tres que ya iban por cerrar la pestana antes
 * de darle al boton es exactamente el tipo de cosa que hace que la gente deje de capturar.
 */
export default function Arqueo({
  accountId,
  fecha,
  inicial,
  volverA,
}: {
  accountId: string;
  fecha: string;
  inicial: number | null;
  volverA: string;
}) {
  const [state, formAction, pending] = useActionState<ArqueoState | undefined, FormData>(
    guardarArqueo,
    undefined,
  );
  // Arranca con lo que diga el servidor. Cuando cambia el corte, quien lo pinta le cambia la
  // `key` y el componente nace otra vez: asi el campo sigue al periodo sin un efecto que
  // reescriba el estado en cada render.
  const [valor, setValor] = useState(inicial === null ? "" : inicial.toFixed(2));

  return (
    <form action={formAction} className="flex items-center justify-end gap-1">
      <input type="hidden" name="accountId" value={accountId} />
      <input type="hidden" name="fecha" value={fecha} />
      <input type="hidden" name="volverA" value={volverA} />
      <input
        name="amount"
        value={valor}
        onChange={(e) => setValor(e.target.value)}
        inputMode="decimal"
        placeholder="—"
        aria-label="Arqueo o saldo en banco"
        title={
          state?.error ??
          "Teclea lo que de verdad habia. Dejalo vacio para quitar el arqueo de este corte."
        }
        className={`w-28 rounded-md border bg-white px-2 py-1 text-right text-sm tabular-nums shadow-xs focus:outline-none focus:ring-2 focus:ring-brand-200 ${
          state?.error ? "border-red-400" : "border-amber-300 bg-amber-50/60"
        }`}
      />
      <button
        type="submit"
        disabled={pending}
        className="rounded-md border border-neutral-200 px-2 py-1 text-xs font-medium text-neutral-600 transition-colors hover:border-neutral-300 hover:text-neutral-900 disabled:opacity-60"
      >
        {pending ? <Girando className="h-3 w-3" /> : "Guardar"}
      </button>
    </form>
  );
}

/**
 * El renglon de la diferencia: lo contado menos lo calculado.
 *
 * En negativo falta dinero y en positivo sobra, como cualquier numero que te falta o te sobra.
 * "Pendiente" mientras no haya arqueo con que comparar.
 */
export function Diferencia({ valor }: { valor: number | null }) {
  if (valor === null) {
    return <span className="text-xs font-normal text-neutral-400">Pendiente</span>;
  }
  // Cuadrado es cuadrado: por debajo de un centavo no hay nada que perseguir.
  if (Math.abs(valor) < 0.01) {
    return <span className="text-xs font-semibold text-emerald-700">Cuadra</span>;
  }
  return (
    <span className="font-semibold text-red-600" title={valor < 0 ? "Falta dinero" : "Sobra dinero"}>
      {formatMoney(valor)}
    </span>
  );
}
