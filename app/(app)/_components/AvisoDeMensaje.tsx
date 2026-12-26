"use client";

import { useEffect } from "react";

/**
 * El aviso que salta en la esquina cuando llega un mensaje y el chat esta cerrado.
 *
 * Sin esto, enterarse de que te escribieron depende de cambiar de pantalla, porque el numerito
 * del menu se calculaba una sola vez al cargar la pagina.
 *
 * Se quita solo a los diez segundos. No lleva boton de "no volver a avisar": quien no quiera
 * que le escriban tiene que decirselo a la persona, no a la app.
 */

const SE_QUITA_SOLO_EN = 10000;

/**
 * Un blip corto, hecho con el sintetizador del navegador en vez de con un archivo de sonido.
 *
 * Asi no hay un mp3 que cargar, ni que servir, ni que se quede a medias con mala senal. Dos
 * notas de un decimo de segundo, bajitas: suena como aviso, no como alarma.
 *
 * El navegador prohibe hacer ruido antes de que la persona toque la pagina. Si pasa eso no es
 * un problema que reportar: el aviso de todos modos se ve.
 */
export function sonarBlip() {
  try {
    type ConAudio = typeof window & { webkitAudioContext?: typeof AudioContext };
    const Fabrica = window.AudioContext ?? (window as ConAudio).webkitAudioContext;
    if (!Fabrica) return;
    const ctx = new Fabrica();
    const ahora = ctx.currentTime;
    for (const [i, hz] of [880, 1320].entries()) {
      const osc = ctx.createOscillator();
      const vol = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = hz;
      const arranca = ahora + i * 0.09;
      vol.gain.setValueAtTime(0.0001, arranca);
      vol.gain.exponentialRampToValueAtTime(0.08, arranca + 0.01);
      vol.gain.exponentialRampToValueAtTime(0.0001, arranca + 0.09);
      osc.connect(vol).connect(ctx.destination);
      osc.start(arranca);
      osc.stop(arranca + 0.1);
    }
    // Cerrar el contexto: cada aviso abre el suyo y dejarlos abiertos los va amontonando.
    window.setTimeout(() => void ctx.close(), 500);
  } catch {
    // Sin sonido, pero con aviso.
  }
}

export default function AvisoDeMensaje({
  autor,
  texto,
  onAbrir,
  onCerrar,
}: {
  autor: string;
  texto: string;
  onAbrir: () => void;
  onCerrar: () => void;
}) {
  useEffect(() => {
    const reloj = window.setTimeout(onCerrar, SE_QUITA_SOLO_EN);
    return () => window.clearTimeout(reloj);
    // autor y texto estan en la lista a proposito: si llega otro mensaje mientras el aviso
    // sigue arriba, el reloj se reinicia y los diez segundos cuentan desde el nuevo.
  }, [autor, texto, onCerrar]);

  return (
    <div className="fixed bottom-5 right-5 z-[60] w-[19rem] max-w-[calc(100vw-2.5rem)]">
      <div className="flex items-start gap-2 rounded-xl border border-neutral-200 bg-white p-3 shadow-2xl">
        <button
          type="button"
          onClick={onAbrir}
          className="min-w-0 flex-1 text-left"
          aria-label={`Abrir el mensaje de ${autor}`}
        >
          <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-neutral-400">
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#d8b24a]" aria-hidden />
            FondoChat
          </p>
          <p className="mt-0.5 truncate text-sm font-semibold text-neutral-900">{autor}</p>
          <p className="line-clamp-2 text-sm text-neutral-600">{texto}</p>
        </button>
        <button
          type="button"
          onClick={onCerrar}
          className="shrink-0 rounded-md px-1.5 py-0.5 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700"
          aria-label="Quitar el aviso"
        >
          ✕
        </button>
      </div>
    </div>
  );
}
