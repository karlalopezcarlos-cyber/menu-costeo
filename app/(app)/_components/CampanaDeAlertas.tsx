"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { leerVistasCrudo, parsearVistas, suscribirseAVistas } from "@/lib/alertas/vistas";

/**
 * La campanita de la barra de arriba, con lo que falta por ver.
 *
 * El numero se pide al servidor DESPUES de que la pagina pinto, no antes: calcularlo tarda
 * segundos --hay que medir la cobertura de cada articulo-- y hacerlo en el layout le sumaria
 * esos segundos a cada pantalla de la app. Mientras no llega, la campanita se ve sin numero,
 * que es exactamente lo que significa: todavia no se sabe.
 *
 * Se pregunta UNA vez por sucursal, no en cada pantalla. La barra de arriba no se vuelve a
 * montar al navegar, asi que colgar esto de la ruta disparaba un calculo de varios segundos en
 * cada clic del menu. Lo que de verdad cambia el numero es cambiar de sucursal, y eso llega
 * como prop desde el servidor.
 *
 * El numero es lo que NO se ha visto, no cuantos problemas hay. Al abrir el centro de alertas
 * se apaga, y vuelve a prender solo cuando aparece algo distinto. Un contador clavado en "9+"
 * deja de mirarse a los tres dias, y entonces tampoco avisa el dia que de verdad cambia algo.
 * Lo que hay sigue completo en la pantalla, que para eso es.
 */
export default function CampanaDeAlertas({ sucursalId }: { sucursalId: string }) {
  const [claves, setClaves] = useState<string[] | null>(null);

  // Lo ya visto se lee del navegador, que no existe al pintar del lado del servidor: por eso
  // useSyncExternalStore, con "" como respuesta del servidor. Tambien es la suscripcion, asi
  // que al abrir la pantalla de alertas la campanita se apaga sola, sin recargar.
  const vistasCrudas = useSyncExternalStore(
    suscribirseAVistas,
    () => leerVistasCrudo(sucursalId),
    () => "",
  );
  const vistas = useMemo(() => parsearVistas(vistasCrudas), [vistasCrudas]);

  useEffect(() => {
    let vigente = true;
    // No se borra lo de antes mientras llega lo nuevo: parpadear en cada cambio de pantalla
    // se ve peor que ensenar un segundo el numero de hace un momento, que casi siempre es el
    // mismo. Se reemplaza cuando el servidor contesta.
    fetch("/api/alertas/resumen")
      .then((r) => (r.ok ? r.json() : null))
      .then((datos) => {
        if (vigente && Array.isArray(datos?.claves)) setClaves(datos.claves);
      })
      // Un numero que no llego no es un error que valga interrumpir a nadie: la campanita se
      // queda sin numero y la pantalla de alertas sigue ahi.
      .catch(() => {});
    return () => {
      vigente = false;
    };
  }, [sucursalId]);

  const sinVer = claves === null ? null : claves.filter((c) => !vistas.has(c)).length;
  const titulo =
    sinVer === null
      ? "Centro de alertas"
      : sinVer === 0
        ? "Centro de alertas: nada nuevo"
        : `${sinVer} ${sinVer === 1 ? "alerta nueva" : "alertas nuevas"}`;

  return (
    <Link
      href="/alertas"
      title={titulo}
      className="relative rounded-md p-2 text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900"
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="h-5 w-5"
        aria-hidden="true"
      >
        <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
        <path d="M13.73 21a2 2 0 0 1-3.46 0" />
      </svg>
      <span className="sr-only">{titulo}</span>
      {sinVer !== null && sinVer > 0 && (
        <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-semibold leading-none text-white">
          {sinVer > 9 ? "9+" : sinVer}
        </span>
      )}
    </Link>
  );
}
