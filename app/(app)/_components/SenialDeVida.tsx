"use client";

import { useEffect, useState } from "react";
import { enLinea, textoDePresencia } from "@/lib/chat/presencia";

/**
 * El punto y el "En linea" / "Activo hace 3 minutos" del encabezado del chat.
 *
 * Igual que el renglon de "Visto": vive en un solo lugar porque FondoChat se pinta en dos --el
 * panel que se desliza y la pantalla completa-- y dos copias terminan diciendo cosas distintas.
 *
 * El reloj de adentro no pregunta nada a la base: solo vuelve a pintar con la hora nueva, para
 * que el punto se apague y el "hace 3 minutos" avance aunque no llegue respuesta del servidor.
 * La marca fresca la trae la respuesta de los relojes que ya corren. Sin esto, "En linea" se
 * quedaria congelado lo que durara la pestania abierta, que es la forma mas facil de que un
 * punto verde mienta.
 */
export default function SenialDeVida({ lastSeenAt }: { lastSeenAt: Date | string | null }) {
  const [ahora, setAhora] = useState(() => new Date());

  useEffect(() => {
    const reloj = setInterval(() => setAhora(new Date()), 30_000);
    return () => clearInterval(reloj);
  }, []);

  if (!lastSeenAt) return null;
  const visto = new Date(lastSeenAt);
  const texto = textoDePresencia(visto, ahora);
  if (!texto) return null;

  const verde = enLinea(visto, ahora);
  return (
    <span className="inline-flex items-center gap-1.5">
      <span
        aria-hidden
        className={`h-1.5 w-1.5 shrink-0 rounded-full ${verde ? "bg-emerald-500" : "bg-neutral-300"}`}
      />
      <span className={verde ? "text-emerald-600" : undefined}>{texto}</span>
    </span>
  );
}
