"use client";

import { useFormStatus } from "react-dom";

/**
 * El boton de enviar de un formulario que tarda, con su senal de que esta trabajando.
 *
 * Nace de la importacion de ventas: leer un archivo de 147 renglones, emparejar cada platillo
 * contra el catalogo y guardarlo toma varios segundos, y en ese rato la pantalla se quedaba
 * exactamente igual que antes de dar clic. Se ve trabada, asi que la gente vuelve a darle, y
 * eso no es un detalle estetico: cada clic de mas es otro lote procesandose.
 *
 * Va con useFormStatus y no con un estado propio porque asi sigue al formulario de verdad: se
 * prende al enviar y no se apaga hasta que el servidor contesta o redirige, sin que la pantalla
 * que lo usa tenga que llevar la cuenta.
 */
export default function BotonDeEnvio({
  children,
  trabajando,
  aviso,
  className = "rounded-md bg-neutral-900 px-3.5 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-neutral-800 disabled:opacity-60",
}: {
  children: React.ReactNode;
  /** Que decir mientras tanto. Que diga QUE esta haciendo, no solo "espera". */
  trabajando: string;
  /** Linea opcional al lado, solo mientras trabaja: cuanto puede tardar, que no le vuelva a dar. */
  aviso?: string;
  className?: string;
}) {
  const { pending } = useFormStatus();

  return (
    <span className="inline-flex flex-wrap items-center gap-3">
      <button type="submit" disabled={pending} className={className}>
        <span className="inline-flex items-center gap-2">
          {pending && (
            <svg className="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <circle
                className="opacity-25"
                cx="12"
                cy="12"
                r="10"
                stroke="currentColor"
                strokeWidth="4"
              />
              <path
                className="opacity-75"
                fill="currentColor"
                d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z"
              />
            </svg>
          )}
          {pending ? trabajando : children}
        </span>
      </button>
      {pending && aviso && <span className="text-sm text-neutral-500">{aviso}</span>}
    </span>
  );
}
