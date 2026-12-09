"use client";

import { useRef, useState, useTransition } from "react";
import Girando from "../../_components/Girando";
import {
  guardarDiasDeCategoria,
  guardarDiasDelNegocio,
  guardarDiasDeProducto,
} from "./actions";
import type { OrigenDeDias } from "@/lib/rotacion-types";

/**
 * Un numero de dias que se edita en su renglon.
 *
 * Vacio significa "hereda", no cero. El campo muestra en gris el valor heredado como
 * marcador de posicion, de modo que se vea cual esta rigiendo sin que parezca capturado:
 * borrarlo devuelve el renglon a lo que diga su categoria, y escribir 0 son cero dias.
 */

const TITULO_DE_ORIGEN: Record<OrigenDeDias, string> = {
  producto: "Configurado en este articulo",
  categoria: "Heredado de su categoria",
  negocio: "Heredado del negocio",
};

export default function DiasEditor({
  nivel,
  id,
  campo,
  valor,
  heredado,
  origen,
  deshabilitado = false,
}: {
  nivel: "producto" | "categoria" | "negocio";
  id?: string;
  campo: "diasObjetivo" | "diasReposicion" | "diasSeguridad";
  /** Lo capturado en ESTE nivel. Null = hereda. */
  valor: number | null;
  /** Lo que acaba rigiendo, se haya capturado aqui o se herede. */
  heredado: number;
  origen?: OrigenDeDias;
  deshabilitado?: boolean;
}) {
  const [pendiente, arranca] = useTransition();
  const [error, setError] = useState<string | null>(null);
  // Lo ultimo que se guardo, para no mandar otra vez lo mismo cuando el campo pierde el foco
  // sin que nadie lo haya tocado.
  const guardado = useRef(valor === null ? "" : String(valor));

  function guardar(texto: string) {
    const limpio = texto.trim();
    if (limpio === guardado.current) return;

    const datos = new FormData();
    datos.set("campo", campo);
    datos.set("valor", limpio);
    if (id) datos.set(nivel === "categoria" ? "categoryId" : "productId", id);

    arranca(async () => {
      try {
        if (nivel === "negocio") await guardarDiasDelNegocio(datos);
        else if (nivel === "categoria") await guardarDiasDeCategoria(datos);
        else await guardarDiasDeProducto(datos);
        guardado.current = limpio;
        setError(null);
      } catch (e) {
        setError(e instanceof Error ? e.message : "No se pudo guardar.");
      }
    });
  }

  if (deshabilitado) {
    return (
      <span className="tabular-nums text-neutral-400" title="Las subrecetas usan el valor del negocio">
        {heredado}
      </span>
    );
  }

  return (
    <span className="inline-flex items-center justify-end gap-1">
      <span className="flex w-4 justify-center text-neutral-400">{pendiente && <Girando className="h-3 w-3" />}</span>
      <input
        type="number"
        min={0}
        step={1}
        inputMode="numeric"
        defaultValue={valor === null ? "" : valor}
        placeholder={String(heredado)}
        title={error ?? (origen ? TITULO_DE_ORIGEN[origen] : undefined)}
        onBlur={(e) => guardar(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
        className={`w-14 rounded-md border px-2 py-1 text-right text-sm tabular-nums ${
          error
            ? "border-red-300 bg-red-50 text-red-700"
            : valor === null
              ? "border-neutral-200 text-neutral-400 placeholder:text-neutral-400"
              : "border-neutral-300 text-neutral-900"
        }`}
      />
    </span>
  );
}
