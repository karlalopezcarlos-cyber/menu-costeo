"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";

/**
 * A que tipo de gasto se manda la comision de esta terminal. Guarda al cambiar, sin boton, como
 * el resto de Configuracion: normalmente se acomodan varias filas seguidas.
 *
 * Se pinta en ambar cuando la cuenta cobra comision y nadie le ha dicho a donde mandarla,
 * porque es la unica combinacion que no sirve de nada: Fondo sabria cuanto se quedo el banco y
 * no tendria donde anotarlo.
 */
export default function TipoDeGastoSelect({
  id,
  initialValue,
  tiposDeGasto,
  falta,
  action,
}: {
  id: string;
  initialValue: string | null;
  tiposDeGasto: { id: string; nombre: string }[];
  falta: boolean;
  action: (id: string, value: string) => Promise<void>;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <select
      defaultValue={initialValue ?? ""}
      disabled={pending}
      onChange={(e) => {
        const valor = e.target.value;
        startTransition(async () => {
          await action(id, valor);
          router.refresh();
        });
      }}
      className={`w-full rounded-md border px-2 py-1 text-sm disabled:text-neutral-400 ${
        falta ? "border-amber-300 bg-amber-50 text-amber-800" : "border-neutral-200"
      }`}
    >
      <option value="">Sin asignar</option>
      {tiposDeGasto.map((t) => (
        <option key={t.id} value={t.id}>
          {t.nombre}
        </option>
      ))}
    </select>
  );
}
