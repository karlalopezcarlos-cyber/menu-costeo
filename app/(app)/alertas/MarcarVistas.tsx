"use client";

import { useEffect } from "react";
import { guardarVistas } from "@/lib/alertas/vistas";

/**
 * Apaga la campanita al abrir esta pantalla.
 *
 * Se marca lo que de verdad se pinto --no todo lo que hay-- y por eso manda las claves y no un
 * "ya vi todo": si manana aparece una alerta nueva, su clave no esta en la lista guardada y la
 * campanita vuelve a prender con esa sola. Las que ya se habian visto no vuelven a contar.
 *
 * No pinta nada: vive aqui nada mas por el efecto.
 */
export default function MarcarVistas({
  sucursalId,
  claves,
}: {
  sucursalId: string;
  claves: string[];
}) {
  const firma = claves.join("|");
  useEffect(() => {
    guardarVistas(sucursalId, firma ? firma.split("|") : []);
  }, [sucursalId, firma]);
  return null;
}
