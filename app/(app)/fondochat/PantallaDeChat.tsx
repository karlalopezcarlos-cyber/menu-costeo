"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import type { Bandeja, DelOtroLado, LecturaAjena, Mensaje } from "@/lib/chat/conversaciones";
import SenialDeVida from "@/app/(app)/_components/SenialDeVida";
import { recadoDeVisto } from "@/lib/chat/visto";
import { abrir, abrirGrupo, borrar, escribirle, mandar, refrescar, verBandeja } from "./actions";

/**
 * FondoChat de cuerpo entero: la lista a la izquierda y la conversacion a la derecha.
 *
 * Usa exactamente las mismas acciones que el panel del menu. Si algun dia las dos pantallas no
 * coinciden en lo que muestran, no va a ser porque una sepa algo que la otra no.
 */

const CADA_CUANTO_PREGUNTA = 2000;

function cuando(fecha: Date): string {
  return new Date(fecha).toLocaleString("es-MX", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function PantallaDeChat() {
  const [bandeja, setBandeja] = useState<Bandeja | null>(null);
  const [enCual, setEnCual] = useState<string | null>(null);
  const [mensajes, setMensajes] = useState<Mensaje[]>([]);
  // Igual que en el panel: las lecturas de los demas se mueven solas --el otro puede abrir la
  // conversacion sin escribir nada-- asi que viven en su propio estado.
  const [lecturas, setLecturas] = useState<LecturaAjena[]>([]);
  const [esGrupo, setEsGrupo] = useState(false);
  const [otro, setOtro] = useState<DelOtroLado | null>(null);
  const [titulo, setTitulo] = useState("");
  const [texto, setTexto] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [enProceso, empezar] = useTransition();
  const finRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (bandeja !== null) return;
    verBandeja()
      .then((r) => {
        if (r.bandeja) setBandeja(r.bandeja);
        else if (r.error) setError(r.error);
      })
      .catch(() => setError("No se pudo abrir FondoChat. Intenta de nuevo."));
  }, [bandeja]);

  useEffect(() => {
    const reloj = setInterval(() => {
      refrescar(enCual)
        .then((r) => {
          if (r.bandeja) setBandeja(r.bandeja);
          if (r.mensajes) setMensajes(r.mensajes);
          if (r.lecturas !== undefined) setLecturas(r.lecturas);
          if (r.esGrupo !== undefined) setEsGrupo(r.esGrupo);
          if (r.otro !== undefined) setOtro(r.otro);
        })
        .catch(() => {
          // Un tropiezo de red no saca un error rojo: al siguiente vuelve.
        });
    }, CADA_CUANTO_PREGUNTA);
    return () => clearInterval(reloj);
  }, [enCual]);

  useEffect(() => {
    if (enCual) finRef.current?.scrollIntoView({ block: "end" });
  }, [mensajes, enCual]);

  type Respuesta = {
    error?: string;
    mensajes?: Mensaje[];
    titulo?: string;
    lecturas?: LecturaAjena[];
    esGrupo?: boolean;
    otro?: DelOtroLado | null;
    bandeja?: Bandeja;
    id?: string;
  };

  function aplicar(promesa: Promise<Respuesta>) {
    empezar(async () => {
      try {
        const r = await promesa;
        setError(r.error ?? null);
        if (r.bandeja) setBandeja(r.bandeja);
        if (r.mensajes) setMensajes(r.mensajes);
        // Contra undefined y no con `if (r.lecturas)`: una lista vacia SI es una respuesta --no
        // la ha leido nadie-- y con un `if` se quedaria pegado el "Visto" anterior.
        if (r.lecturas !== undefined) setLecturas(r.lecturas);
        if (r.esGrupo !== undefined) setEsGrupo(r.esGrupo);
        if (r.otro !== undefined) setOtro(r.otro);
        if (r.titulo) setTitulo(r.titulo);
        if (r.id) setEnCual(r.id);
      } catch {
        setError("No se pudo. Intenta de nuevo.");
      }
    });
  }

  function entrar(id: string) {
    setEnCual(id);
    setMensajes([]);
    setLecturas([]);
    setOtro(null);
    aplicar(abrir(id));
  }

  const recado = recadoDeVisto(mensajes, lecturas, esGrupo);
  const grupo = bandeja?.conversaciones.find((c) => c.esGrupo) ?? null;
  const directas = bandeja?.conversaciones.filter((c) => !c.esGrupo) ?? [];
  const sinEstrenar = bandeja?.gente.filter((g) => g.conversacionId === null) ?? [];

  return (
    <div className="flex h-[70vh] overflow-hidden rounded-xl border border-neutral-200 bg-white">
      <div className="w-72 shrink-0 overflow-y-auto border-r border-neutral-200 p-2">
        {!bandeja && <p className="px-2 py-2 text-sm text-neutral-500">Abriendo...</p>}

        {bandeja && (
          <button
            type="button"
            onClick={() => (grupo ? entrar(grupo.id) : aplicar(abrirGrupo()))}
            className={`w-full rounded-lg px-2.5 py-2 text-left hover:bg-neutral-50 ${
              grupo && enCual === grupo.id ? "bg-neutral-100" : ""
            }`}
          >
            <span className="flex items-center justify-between gap-2">
              <span className="truncate text-sm font-medium text-neutral-900">Todo el equipo</span>
              {grupo && grupo.sinLeer > 0 && <Numerito n={grupo.sinLeer} />}
            </span>
            <span className="block truncate text-xs text-neutral-500">
              {grupo?.ultimo ?? "Toda la sucursal"}
            </span>
          </button>
        )}

        {directas.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => entrar(c.id)}
            className={`mt-0.5 w-full rounded-lg px-2.5 py-2 text-left hover:bg-neutral-50 ${
              enCual === c.id ? "bg-neutral-100" : ""
            }`}
          >
            <span className="flex items-center justify-between gap-2">
              <span className="truncate text-sm font-medium text-neutral-900">{c.titulo}</span>
              {c.sinLeer > 0 && <Numerito n={c.sinLeer} />}
            </span>
            <span className="block truncate text-xs text-neutral-500">
              {c.ultimo ?? "Sin mensajes"}
            </span>
          </button>
        ))}

        {sinEstrenar.length > 0 && (
          <p className="mt-3 px-2.5 text-[11px] font-semibold uppercase tracking-wide text-neutral-400">
            Empezar con
          </p>
        )}
        {sinEstrenar.map((g) => (
          <button
            key={g.id}
            type="button"
            onClick={() => aplicar(escribirle(g.id))}
            className="mt-0.5 w-full truncate rounded-lg px-2.5 py-1.5 text-left text-sm text-neutral-600 hover:bg-neutral-50"
          >
            {g.nombre}
          </button>
        ))}
      </div>

      <div className="flex min-w-0 flex-1 flex-col">
        {error && <p className="bg-red-50 px-4 py-2 text-sm text-red-700">{error}</p>}

        {!enCual ? (
          <p className="m-auto max-w-xs text-center text-sm text-neutral-500">
            Escoge una conversacion de la izquierda, o empieza una nueva.
          </p>
        ) : (
          <>
            <div className="border-b border-neutral-200 px-4 py-2.5">
              <p className="text-sm font-semibold text-neutral-900">{titulo || "..."}</p>
              {otro?.lastSeenAt && (
                <p className="mt-0.5 text-xs text-neutral-500">
                  <SenialDeVida lastSeenAt={otro.lastSeenAt} />
                </p>
              )}
            </div>
            <div className="flex-1 space-y-2 overflow-y-auto px-4 py-3">
              {mensajes.length === 0 && (
                <p className="text-sm text-neutral-500">Nada todavia. Escribe el primero.</p>
              )}
              {mensajes.map((m) => (
                <Globo key={m.id} mensaje={m} onBorrar={() => aplicar(borrar(m.id, enCual))} />
              ))}
              {recado && (
                <p className="px-1 text-right text-[11px] text-neutral-400">{recado}</p>
              )}
              <div ref={finRef} />
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!texto.trim()) return;
                const salida = texto;
                setTexto("");
                aplicar(mandar(enCual, salida));
              }}
              className="flex items-center gap-2 border-t border-neutral-200 px-4 py-3"
            >
              <input
                value={texto}
                onChange={(e) => setTexto(e.target.value)}
                maxLength={2000}
                placeholder="Escribe un mensaje..."
                className="min-w-0 flex-1 rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-400 focus:outline-none"
              />
              <button
                type="submit"
                disabled={enProceso || !texto.trim()}
                className="shrink-0 rounded-md bg-neutral-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
              >
                Enviar
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}

function Numerito({ n }: { n: number }) {
  return (
    <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-[#d8b24a] px-1.5 text-[11px] font-semibold leading-none text-neutral-900">
      {n > 9 ? "9+" : n}
    </span>
  );
}

function Globo({ mensaje: m, onBorrar }: { mensaje: Mensaje; onBorrar: () => void }) {
  if (m.borrado) {
    return (
      <div className={`flex ${m.mio ? "justify-end" : "justify-start"}`}>
        <p className="rounded-lg bg-neutral-100 px-3 py-1.5 text-xs italic text-neutral-400">
          Mensaje borrado
        </p>
      </div>
    );
  }
  return (
    <div className={`flex ${m.mio ? "justify-end" : "justify-start"}`}>
      <div className={`max-w-[70%] ${m.mio ? "text-right" : ""}`}>
        {!m.mio && <p className="px-1 text-[11px] font-semibold text-neutral-500">{m.autor}</p>}
        <div
          className={`inline-block rounded-2xl px-3 py-1.5 text-sm ${
            m.mio ? "bg-neutral-900 text-white" : "bg-neutral-100 text-neutral-800"
          }`}
        >
          <p className="whitespace-pre-line text-left">{m.texto}</p>
        </div>
        <p className="px-1 text-[11px] text-neutral-400">
          {cuando(m.cuando)}
          {m.mio && (
            <>
              {" · "}
              <button
                type="button"
                onClick={onBorrar}
                className="font-medium text-neutral-400 hover:text-red-600"
              >
                borrar
              </button>
            </>
          )}
        </p>
      </div>
    </div>
  );
}
