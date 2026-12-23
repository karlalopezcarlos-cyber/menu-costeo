"use client";

import { useEffect, useRef } from "react";
import { verVistos } from "./actions";

/**
 * Manda el "visto" de los avisos que se estan pintando.
 *
 * Despues de pintar y no mientras se arma la pagina: una pantalla que escribe al construirse
 * deja de poder guardarse en cache, y marcaria como visto un aviso que nadie alcanzo a ver
 * porque la pestana se cerro antes de cargar. Asi el visto significa lo que dice.
 *
 * No pinta nada; vive aqui nada mas por el efecto.
 */
export default function MarcarVistos({ ids }: { ids: string[] }) {
  const firma = ids.join("|");
  const yaMandado = useRef<string | null>(null);

  useEffect(() => {
    if (!firma || yaMandado.current === firma) return;
    yaMandado.current = firma;
    // Si falla no pasa nada: el visto se vuelve a intentar la proxima vez que se abra el
    // tablero, y no hay nada que decirle a quien solo venia a leer.
    void verVistos(firma.split("|")).catch(() => {});
  }, [firma]);

  return null;
}
