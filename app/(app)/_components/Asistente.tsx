"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

/**
 * El asistente de Fondo: un panel lateral donde se le puede preguntar como hacer las cosas.
 *
 * No es un chat de preguntas sueltas. Consulta los datos de la sucursal para contestar con lo
 * que de verdad hay --si el producto existe, con que folio quedo la compra-- y puede ofrecer
 * un boton para ir a la pantalla correcta. Lo que no hace es capturar: eso lo hace la persona,
 * a proposito.
 */

type Parte =
  | { tipo: "texto"; texto: string }
  | { tipo: "abrir"; ruta: string; nombre: string };

type Mensaje =
  | { role: "user"; texto: string }
  | { role: "assistant"; partes: Parte[] };

/** Lo que manda el servidor, un objeto por linea. */
type Evento =
  | { t: "texto"; v: string }
  | { t: "abrir"; ruta: string; nombre: string }
  | { t: "consultando"; que: string };

const QUE_ESTA_HACIENDO: Record<string, string> = {
  buscar_producto: "Buscando en tus productos...",
  buscar_proveedor: "Buscando en tus proveedores...",
  compras_recientes: "Revisando tus ultimas compras...",
  conteos_recientes: "Revisando tus conteos...",
  abrir_pantalla: "Preparando la pantalla...",
};

const MARCAS: Record<string, { clase: string; etiqueta: string }> = {
  ok: {
    clase: "border-emerald-200 bg-emerald-50 text-emerald-800",
    etiqueta: "Listo",
  },
  falta: {
    clase: "border-amber-200 bg-amber-50 text-amber-800",
    etiqueta: "Falta antes",
  },
  alto: {
    clase: "border-red-200 bg-red-50 text-red-800",
    etiqueta: "Ojo",
  },
};

const EJEMPLOS = [
  "Quiero registrar una compra pero no se como",
  "Como doy de alta un producto nuevo?",
  "Ya subi la compra, quedo bien?",
  "Donde veo cuanto le debo a un proveedor?",
];

export default function Asistente({
  abierto,
  onCerrar,
}: {
  abierto: boolean;
  onCerrar: () => void;
}) {
  const router = useRouter();
  const [mensajes, setMensajes] = useState<Mensaje[]>([]);
  const [entrada, setEntrada] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [haciendo, setHaciendo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const finRef = useRef<HTMLDivElement>(null);
  const campoRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (abierto) campoRef.current?.focus();
  }, [abierto]);

  function alFinal() {
    requestAnimationFrame(() => finRef.current?.scrollIntoView({ behavior: "smooth" }));
  }

  /** El historial que ve el servidor: solo texto, sin los botones. */
  function historial(lista: Mensaje[]) {
    return lista.map((m) =>
      m.role === "user"
        ? { role: "user" as const, content: m.texto }
        : {
            role: "assistant" as const,
            content: m.partes
              .filter((p): p is { tipo: "texto"; texto: string } => p.tipo === "texto")
              .map((p) => p.texto)
              .join(""),
          },
    );
  }

  async function enviar(texto: string) {
    const pregunta = texto.trim();
    if (!pregunta || enviando) return;
    setError(null);
    setEntrada("");

    const conPregunta: Mensaje[] = [...mensajes, { role: "user", texto: pregunta }];
    setMensajes([...conPregunta, { role: "assistant", partes: [] }]);
    setEnviando(true);
    alFinal();

    try {
      const respuesta = await fetch("/api/asistente", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: historial(conPregunta) }),
      });

      if (!respuesta.ok || !respuesta.body) {
        const datos = await respuesta.json().catch(() => null);
        throw new Error(datos?.error ?? "No se pudo obtener respuesta.");
      }

      const lector = respuesta.body.getReader();
      const decodificador = new TextDecoder();
      const partes: Parte[] = [];
      let resto = "";

      // El cuerpo llega en pedazos que no respetan los saltos de linea, asi que lo que sobra
      // de un pedazo se guarda y se pega al principio del siguiente.
      while (true) {
        const { done, value } = await lector.read();
        if (done) break;
        resto += decodificador.decode(value, { stream: true });
        const lineas = resto.split("\n");
        resto = lineas.pop() ?? "";

        for (const linea of lineas) {
          if (!linea.trim()) continue;
          let evento: Evento;
          try {
            evento = JSON.parse(linea) as Evento;
          } catch {
            continue;
          }

          if (evento.t === "texto") {
            const ultima = partes[partes.length - 1];
            if (ultima && ultima.tipo === "texto") ultima.texto += evento.v;
            else partes.push({ tipo: "texto", texto: evento.v });
            setHaciendo(null);
          } else if (evento.t === "abrir") {
            partes.push({ tipo: "abrir", ruta: evento.ruta, nombre: evento.nombre });
            setHaciendo(null);
          } else if (evento.t === "consultando") {
            setHaciendo(QUE_ESTA_HACIENDO[evento.que] ?? "Revisando tus datos...");
          }
        }

        setMensajes([...conPregunta, { role: "assistant", partes: [...partes] }]);
        alFinal();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo obtener respuesta.");
      setMensajes(conPregunta);
    } finally {
      setEnviando(false);
      setHaciendo(null);
      alFinal();
    }
  }

  if (!abierto) return null;

  return (
    <aside
      className="fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col border-l border-neutral-200 bg-white shadow-2xl"
      aria-label="Asistente de Fondo"
    >
      <header className="flex items-center justify-between border-b border-neutral-200 px-4 py-3">
        <div>
          <p className="text-sm font-semibold text-neutral-900">Asistente</p>
          <p className="text-xs text-neutral-500">Te guia; capturar lo haces tu.</p>
        </div>
        <button
          type="button"
          onClick={onCerrar}
          className="rounded-md px-2 py-1 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700"
          aria-label="Cerrar el asistente"
        >
          ✕
        </button>
      </header>

      <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
        {mensajes.length === 0 && (
          <div className="space-y-3">
            <p className="text-sm text-neutral-600">
              Preguntame como hacer algo en Fondo. Reviso tus datos antes de contestarte y te
              abro la pantalla que necesites.
            </p>
            <div className="space-y-1.5">
              {EJEMPLOS.map((ejemplo) => (
                <button
                  key={ejemplo}
                  type="button"
                  onClick={() => enviar(ejemplo)}
                  className="block w-full rounded-md border border-neutral-200 px-3 py-2 text-left text-sm text-neutral-700 hover:border-neutral-300 hover:bg-neutral-50"
                >
                  {ejemplo}
                </button>
              ))}
            </div>
          </div>
        )}

        {mensajes.map((mensaje, i) =>
          mensaje.role === "user" ? (
            <div key={i} className="flex justify-end">
              <p className="max-w-[85%] rounded-lg bg-neutral-900 px-3 py-2 text-sm text-white">
                {mensaje.texto}
              </p>
            </div>
          ) : (
            <div key={i} className="space-y-2">
              {mensaje.partes.map((parte, j) =>
                parte.tipo === "texto" ? (
                  <Texto key={j} texto={parte.texto} />
                ) : (
                  <button
                    key={j}
                    type="button"
                    onClick={() => router.push(parte.ruta)}
                    className="flex w-full items-center justify-between rounded-md border border-neutral-900 bg-neutral-900 px-3 py-2 text-sm font-medium text-white hover:bg-neutral-800"
                  >
                    <span>Abrir {parte.nombre}</span>
                    <span aria-hidden>→</span>
                  </button>
                ),
              )}
            </div>
          ),
        )}

        {haciendo && <p className="text-xs italic text-neutral-400">{haciendo}</p>}
        {enviando && !haciendo && <p className="text-xs italic text-neutral-400">Pensando...</p>}
        {error && (
          <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        )}
        <div ref={finRef} />
      </div>

      <div className="border-t border-neutral-200 p-3">
        <textarea
          ref={campoRef}
          rows={2}
          value={entrada}
          onChange={(e) => setEntrada(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              enviar(entrada);
            }
          }}
          placeholder="Que quieres hacer?"
          className="w-full resize-none rounded-md border border-neutral-200 px-3 py-2 text-sm focus:border-neutral-400 focus:outline-none"
        />
        <div className="mt-2 flex items-center justify-between">
          <span className="text-[11px] text-neutral-400">Enter para enviar</span>
          <button
            type="button"
            onClick={() => enviar(entrada)}
            disabled={enviando || !entrada.trim()}
            className="rounded-md bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40"
          >
            Enviar
          </button>
        </div>
      </div>
    </aside>
  );
}

/**
 * El texto del asistente, con los avisos de color.
 *
 * Una linea que empieza con ::ok::, ::falta:: o ::alto:: se pinta como aviso. Es lo que
 * convierte una respuesta en algo que se puede leer de reojo mientras se captura: el verde
 * dice que ya quedo, el ambar que falta algo antes, el rojo que hay algo mal.
 */
function Texto({ texto }: { texto: string }) {
  const lineas = texto.split("\n");

  return (
    <div className="space-y-1.5">
      {lineas.map((linea, i) => {
        const marca = /^::(ok|falta|alto)::\s*(.*)$/.exec(linea.trim());
        if (marca) {
          const estilo = MARCAS[marca[1]];
          return (
            <p key={i} className={`rounded-md border px-3 py-2 text-sm ${estilo.clase}`}>
              <span className="mr-1.5 text-[10px] font-semibold uppercase tracking-wider opacity-70">
                {estilo.etiqueta}
              </span>
              {marca[2]}
            </p>
          );
        }
        if (!linea.trim()) return null;
        return (
          <p key={i} className="whitespace-pre-wrap text-sm leading-relaxed text-neutral-700">
            {linea}
          </p>
        );
      })}
    </div>
  );
}
