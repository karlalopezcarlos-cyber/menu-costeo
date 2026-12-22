"use client";

import { useCallback, useState } from "react";

/**
 * El aviso rojo que aparece abajo cuando una accion no se pudo hacer.
 *
 * Por que existe. Muchas acciones de borrar y guardar avientan el error en vez de devolverlo, y
 * Next.js tapa el mensaje en produccion por seguridad: lo que ve quien captura es una pantalla
 * en blanco que dice "This page couldn't load". Eso no le dice nada a nadie, y con el cierre de
 * periodo se volvio facil de encontrar: intentar capturar en un periodo cerrado es un caso
 * normal, no una falla del sistema.
 *
 * La regla, de aqui en adelante: una accion que puede fallar por algo que el usuario puede
 * entender DEVUELVE `{ error }`; solo se avienta lo que de verdad es una falla.
 */
export function AvisoDeError({
  mensaje,
  onCerrar,
}: {
  mensaje: string | null;
  onCerrar: () => void;
}) {
  if (!mensaje) return null;
  return (
    <div className="fixed inset-x-0 bottom-6 z-50 flex justify-center px-4">
      <div className="flex max-w-2xl items-start gap-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 shadow-lg">
        <p className="text-sm text-red-700">{mensaje}</p>
        <button
          type="button"
          onClick={onCerrar}
          className="shrink-0 text-sm font-medium text-red-500 hover:underline"
        >
          Cerrar
        </button>
      </div>
    </div>
  );
}

/**
 * El par de siempre: una funcion para avisar y el aviso ya pintado.
 *
 *   const { avisar, aviso } = useAvisoDeError();
 *   ...
 *   const r = await borrarAlgo(id);
 *   if (r?.error) avisar(r.error);
 *   ...
 *   return (<>{aviso}...</>);
 */
export function useAvisoDeError() {
  const [mensaje, setMensaje] = useState<string | null>(null);
  const avisar = useCallback((texto: string) => setMensaje(texto), []);
  const cerrar = useCallback(() => setMensaje(null), []);
  return {
    avisar,
    aviso: <AvisoDeError mensaje={mensaje} onCerrar={cerrar} />,
  };
}
