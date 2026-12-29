"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import type { Bandeja, LecturaAjena, Mensaje } from "@/lib/chat/conversaciones";
import { recadoDeVisto } from "@/lib/chat/visto";
import type { DelOtroLado } from "@/lib/chat/conversaciones";
import SenialDeVida from "@/app/(app)/_components/SenialDeVida";
import {
  abrir,
  abrirGrupo,
  borrar,
  escribirle,
  mandar,
  refrescar,
  verBandeja,
} from "@/app/(app)/fondochat/actions";

/**
 * FondoChat en un panel que se abre encima de la pantalla en la que estes.
 *
 * Abierto pregunta cada dos segundos por la conversacion que estas leyendo. Cerrado no carga
 * nada: de los mensajes nuevos se entera el menu, con una consulta mucho mas barata y mas
 * espaciada, y es el menu quien saca el aviso de la esquina.
 *
 * Dos segundos y no medio: no hay forma de empujar desde el servidor sin montar otra pieza, y
 * una conexion abierta por persona, todo el dia, en todas las sucursales, no vale los cuatro
 * segundos que ahorra en una conversacion de cuatro personas.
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

export default function PanelDeChat({
  abierto,
  abrirEn,
  onCerrar,
  onSinLeer,
}: {
  abierto: boolean;
  /** En cual conversacion entrar al abrirse, cuando se abre desde el aviso de la esquina. */
  abrirEn?: string | null;
  onCerrar: () => void;
  /**
   * Cuantos quedan sin leer, para el numerito del menu.
   *
   * Mientras el panel esta abierto el menu deja de preguntar por su cuenta y se fia de esto:
   * abrir una conversacion la marca leida aqui adentro, y el numerito tiene que bajar en el
   * mismo momento, no quince segundos despues.
   */
  onSinLeer?: (n: number) => void;
}) {
  const [bandeja, setBandeja] = useState<Bandeja | null>(null);
  const [enCual, setEnCual] = useState<string | null>(null);
  const [mensajes, setMensajes] = useState<Mensaje[]>([]);
  // Hasta donde leyeron los demas. Se guarda aparte de los mensajes porque cambia por su cuenta:
  // el otro puede abrir la conversacion sin que se diga nada nuevo, y el "Visto" tiene que
  // moverse con eso.
  const [lecturas, setLecturas] = useState<LecturaAjena[]>([]);
  const [esGrupo, setEsGrupo] = useState(false);
  const [otro, setOtro] = useState<DelOtroLado | null>(null);
  const [titulo, setTitulo] = useState("");
  const [texto, setTexto] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [enProceso, empezar] = useTransition();
  const finRef = useRef<HTMLDivElement>(null);
  const campoRef = useRef<HTMLInputElement>(null);

  // Nada se carga hasta que se abre la primera vez: quien nunca use el chat no paga ni una
  // consulta.
  useEffect(() => {
    if (!abierto || bandeja !== null) return;
    verBandeja()
      .then((r) => {
        if (r.bandeja) setBandeja(r.bandeja);
        else if (r.error) setError(r.error);
      })
      .catch(() => setError("No se pudo abrir FondoChat. Intenta de nuevo."));
  }, [abierto, bandeja]);

  // El reloj. Solo mientras el panel esta abierto, y se apaga al cerrarlo.
  useEffect(() => {
    if (!abierto) return;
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
          // Un tropiezo de red no tiene por que sacar un error rojo: al siguiente vuelve.
        });
    }, CADA_CUANTO_PREGUNTA);
    return () => clearInterval(reloj);
  }, [abierto, enCual]);

  // Hasta abajo al entrar y cada vez que llega algo, que es donde esta lo que importa.
  useEffect(() => {
    if (enCual) finRef.current?.scrollIntoView({ block: "end" });
  }, [mensajes, enCual]);

  // El numerito del menu, cada vez que la bandeja cambia aqui adentro.
  useEffect(() => {
    if (bandeja) onSinLeer?.(bandeja.sinLeer);
  }, [bandeja, onSinLeer]);

  function recibir(r: {
    error?: string;
    mensajes?: Mensaje[];
    titulo?: string;
    lecturas?: LecturaAjena[];
    esGrupo?: boolean;
    otro?: DelOtroLado | null;
    bandeja?: Bandeja;
    id?: string;
  }) {
    if (r.error) setError(r.error);
    else setError(null);
    if (r.bandeja) setBandeja(r.bandeja);
    if (r.mensajes) setMensajes(r.mensajes);
    // Sin lista no es "no leyo nadie", es que la respuesta no venia de una conversacion: por eso
    // se compara contra undefined y no se usa un `if (r.lecturas)`, que dejaria el "Visto" viejo
    // pegado cuando de verdad ya nadie ha leido.
    if (r.lecturas !== undefined) setLecturas(r.lecturas);
    if (r.esGrupo !== undefined) setEsGrupo(r.esGrupo);
    if (r.otro !== undefined) setOtro(r.otro);
    if (r.titulo) setTitulo(r.titulo);
    if (r.id) setEnCual(r.id);
  }

  function aplicar(promesa: Promise<Parameters<typeof recibir>[0]>) {
    empezar(async () => {
      try {
        recibir(await promesa);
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

  // Abierto desde el aviso de la esquina: entra derecho a esa conversacion, no a la lista. No
  // llama a entrar() para no arrastrarlo a la lista de dependencias: aqui se hace lo mismo.
  const vinoDe = useRef<string | null>(null);
  useEffect(() => {
    if (!abierto) {
      // Cerrarlo olvida de donde se abrio, para que el mismo aviso vuelva a funcionar maniana.
      vinoDe.current = null;
      return;
    }
    if (!abrirEn || vinoDe.current === abrirEn) return;
    vinoDe.current = abrirEn;
    setEnCual(abrirEn);
    setMensajes([]);
    setLecturas([]);
    setOtro(null);
    void abrir(abrirEn)
      .then((r) => {
        if (r.error) setError(r.error);
        if (r.bandeja) setBandeja(r.bandeja);
        if (r.mensajes) setMensajes(r.mensajes);
        if (r.lecturas !== undefined) setLecturas(r.lecturas);
        if (r.esGrupo !== undefined) setEsGrupo(r.esGrupo);
        if (r.otro !== undefined) setOtro(r.otro);
        if (r.titulo) setTitulo(r.titulo);
      })
      .catch(() => setError("No se pudo abrir la conversacion. Intenta de nuevo."));
  }, [abierto, abrirEn]);

  function enviar(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!enCual || !texto.trim()) return;
    const salida = texto;
    setTexto("");
    aplicar(mandar(enCual, salida));
  }

  if (!abierto) return null;

  const enLaLista = enCual === null;
  const recado = recadoDeVisto(mensajes, lecturas, esGrupo);

  return (
    <aside
      className="fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col border-l border-neutral-200 bg-white shadow-2xl"
      aria-label="FondoChat"
    >
      <header className="flex items-center justify-between border-b border-neutral-200 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          {!enLaLista && (
            <button
              type="button"
              onClick={() => {
                setEnCual(null);
                setTitulo("");
              }}
              className="rounded-md px-1.5 py-1 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700"
              aria-label="Regresar a la lista"
            >
              ‹
            </button>
          )}
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-neutral-900">
              {enLaLista ? "FondoChat" : titulo || "..."}
            </p>
            <p className="truncate text-xs text-neutral-500">
              {enLaLista ? (
                "Solo con gente de esta sucursal."
              ) : otro?.lastSeenAt ? (
                <SenialDeVida lastSeenAt={otro.lastSeenAt} />
              ) : (
                "Se borra solo a los 90 dias."
              )}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {/* La pantalla completa se llega desde aqui y no desde el menu: FondoChat sale una
              sola vez alla arriba, con su numerito, y quien quiera mas espacio lo pide desde
              adentro. Dos entradas al mismo lugar en el mismo menu solo estorban. */}
          <Link
            href="/fondochat"
            onClick={onCerrar}
            title="Verlo en pantalla completa"
            className="rounded-md px-2 py-1 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700"
            aria-label="Verlo en pantalla completa"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="h-4 w-4"
            >
              <path d="M9 3H3v6M15 21h6v-6M3 3l7 7M21 21l-7-7" />
            </svg>
          </Link>
          <button
            type="button"
            onClick={onCerrar}
            className="rounded-md px-2 py-1 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700"
            aria-label="Cerrar FondoChat"
          >
            ✕
          </button>
        </div>
      </header>

      {error && (
        <p className="border-b border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">{error}</p>
      )}

      {enLaLista ? (
        <Lista bandeja={bandeja} onEntrar={entrar} aplicar={aplicar} />
      ) : (
        <>
          <div className="flex-1 space-y-2 overflow-y-auto px-4 py-3">
            {mensajes.length === 0 && (
              <p className="text-sm text-neutral-500">
                Nada todavia. Escribe el primero aqui abajo.
              </p>
            )}
            {mensajes.map((m) => (
              <Globo key={m.id} mensaje={m} onBorrar={() => aplicar(borrar(m.id, enCual))} />
            ))}
            {recado && (
              <p className="px-1 text-right text-[11px] text-neutral-400">{recado}</p>
            )}
            <div ref={finRef} />
          </div>

          <form onSubmit={enviar} className="flex items-center gap-2 border-t border-neutral-200 px-4 py-3">
            <input
              ref={campoRef}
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
    </aside>
  );
}

function Lista({
  bandeja,
  onEntrar,
  aplicar,
}: {
  bandeja: Bandeja | null;
  onEntrar: (id: string) => void;
  aplicar: (promesa: Promise<{ id?: string; error?: string }>) => void;
}) {
  if (!bandeja) {
    return <p className="px-4 py-3 text-sm text-neutral-500">Abriendo FondoChat...</p>;
  }

  const grupo = bandeja.conversaciones.find((c) => c.esGrupo) ?? null;
  const directas = bandeja.conversaciones.filter((c) => !c.esGrupo);
  // Gente con la que todavia no hay nada escrito: no tiene caso repetirla abajo si ya aparece
  // como conversacion arriba.
  const sinEstrenar = bandeja.gente.filter((g) => g.conversacionId === null);

  return (
    <div className="flex-1 overflow-y-auto px-2 py-2">
      <button
        type="button"
        onClick={() => (grupo ? onEntrar(grupo.id) : aplicar(abrirGrupo()))}
        className="flex w-full items-start gap-3 rounded-lg px-2 py-2.5 text-left hover:bg-neutral-50"
      >
        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-neutral-900 text-xs font-semibold text-white">
          EQ
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2">
            <span className="truncate text-sm font-medium text-neutral-900">Todo el equipo</span>
            {grupo?.cuando && (
              <span className="shrink-0 text-xs text-neutral-400">{cuando(grupo.cuando)}</span>
            )}
          </span>
          <span className="block truncate text-xs text-neutral-500">
            {grupo?.ultimo ?? "Toda la sucursal. Nadie queda fuera."}
          </span>
        </span>
        {grupo && grupo.sinLeer > 0 && <Numerito n={grupo.sinLeer} />}
      </button>

      {directas.length > 0 && (
        <p className="mt-3 px-2 text-[11px] font-semibold uppercase tracking-wide text-neutral-400">
          Conversaciones
        </p>
      )}
      {directas.map((c) => (
        <button
          key={c.id}
          type="button"
          onClick={() => onEntrar(c.id)}
          className="flex w-full items-start gap-3 rounded-lg px-2 py-2.5 text-left hover:bg-neutral-50"
        >
          <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-neutral-200 text-xs font-semibold text-neutral-700">
            {c.titulo.slice(0, 2).toUpperCase()}
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex items-baseline justify-between gap-2">
              <span className="truncate text-sm font-medium text-neutral-900">{c.titulo}</span>
              {c.cuando && (
                <span className="shrink-0 text-xs text-neutral-400">{cuando(c.cuando)}</span>
              )}
            </span>
            <span className="block truncate text-xs text-neutral-500">{c.ultimo ?? "Sin mensajes"}</span>
          </span>
          {c.sinLeer > 0 && <Numerito n={c.sinLeer} />}
        </button>
      ))}

      {sinEstrenar.length > 0 && (
        <>
          <p className="mt-3 px-2 text-[11px] font-semibold uppercase tracking-wide text-neutral-400">
            Empezar con
          </p>
          {sinEstrenar.map((g) => (
            <button
              key={g.id}
              type="button"
              onClick={() => aplicar(escribirle(g.id))}
              className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-neutral-50"
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-dashed border-neutral-300 text-xs font-semibold text-neutral-400">
                {g.nombre.slice(0, 2).toUpperCase()}
              </span>
              <span className="truncate text-sm text-neutral-700">{g.nombre}</span>
            </button>
          ))}
        </>
      )}

      {bandeja.gente.length === 0 && (
        <p className="mt-3 px-2 text-xs text-neutral-500">
          Nadie mas tiene acceso a esta sucursal todavia, asi que por ahora no hay con quien
          escribirse.
        </p>
      )}
    </div>
  );
}

function Numerito({ n }: { n: number }) {
  return (
    <span className="mt-1 flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-[#d8b24a] px-1.5 text-[11px] font-semibold leading-none text-neutral-900">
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
    <div className={`group flex ${m.mio ? "justify-end" : "justify-start"}`}>
      <div className={`max-w-[82%] ${m.mio ? "text-right" : ""}`}>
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
