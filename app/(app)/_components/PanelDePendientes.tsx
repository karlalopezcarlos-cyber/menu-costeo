"use client";

import Image from "next/image";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import type { Libreta, Pendiente } from "@/lib/pendientes/lista";
import {
  anotar,
  cambiarCaptura,
  comentar,
  compartir,
  corregir,
  mandar,
  palomear,
  quitar,
  quitarCaptura,
  quitarComentario,
  verLibreta,
} from "@/app/(app)/pendientes/actions";

/**
 * La libreta de pendientes, en un panel que se abre encima de la pantalla en la que estes.
 *
 * Panel y no pantalla propia a proposito: un pendiente se anota a media captura de una compra
 * --"falta la factura de esta"-- y mandar a la persona a otra pantalla para anotarlo es
 * justamente lo que hace que no lo anote.
 *
 * No se carga nada hasta que se abre la primera vez: quien nunca lo use no paga ni una
 * consulta. Cada accion devuelve la libreta entera ya recalculada del lado del servidor, asi
 * que el avance nunca se calcula aqui y no se puede desincronizar.
 */
/** La hora de un comentario, corta: el dia y la hora, sin el ano que nadie necesita. */
function cuando(fecha: Date): string {
  return new Date(fecha).toLocaleString("es-MX", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function PanelDePendientes({
  abierto,
  onCerrar,
}: {
  abierto: boolean;
  onCerrar: () => void;
}) {
  const [libreta, setLibreta] = useState<Libreta | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [texto, setTexto] = useState("");
  const [captura, setCaptura] = useState<File | null>(null);
  const [arrastrando, setArrastrando] = useState(false);
  const [enProceso, empezar] = useTransition();
  const campoRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!abierto || libreta !== null) return;
    verLibreta()
      .then((r) => {
        if (r.libreta) setLibreta(r.libreta);
        else if (r.error) setError(r.error);
      })
      .catch(() => setError("No se pudo abrir tu libreta. Intenta de nuevo."));
  }, [abierto, libreta]);

  // Se deduce en vez de guardarse: mientras no haya libreta ni error, es que viene en camino.
  // Un estado aparte habria que prenderlo dentro del efecto, que es justo lo que el compilador
  // de React no deja hacer, y ademas se puede quedar prendido si algo sale por otra rama.
  const cargando = abierto && libreta === null && error === null;

  useEffect(() => {
    if (abierto) campoRef.current?.focus();
  }, [abierto]);

  // La vista previa de lo que todavia no se guarda sale de un URL de objeto. Se arma con
  // useMemo y se suelta en un efecto aparte: no es estado que haya que guardar --se deduce de
  // la captura-- y meterlo en un useState obligaria a escribirlo desde dentro de un efecto,
  // que es justo lo que el compilador de React no deja. El revoke si hace falta: sin el, cada
  // recorte pegado se queda en memoria hasta recargar la pagina.
  const previa = useMemo(() => (captura ? URL.createObjectURL(captura) : null), [captura]);
  useEffect(() => {
    if (!previa) return;
    return () => URL.revokeObjectURL(previa);
  }, [previa]);

  /**
   * Pegar un recorte de pantalla con Cmd+V.
   *
   * Es la forma natural de meter una captura y el selector de archivos no la cubre: un recorte
   * hecho con Cmd+Shift+Ctrl+4 vive en el portapapeles y nunca llega a ser un archivo en el
   * disco. El oyente va en la ventana mientras el panel esta abierto, para que funcione sin
   * tener que acertarle a un campo; y si lo pegado no trae imagen no se toca nada, para no
   * estorbarle a quien solo esta pegando texto en el renglon.
   */
  useEffect(() => {
    if (!abierto) return;
    function alPegar(evento: ClipboardEvent) {
      const imagen = [...(evento.clipboardData?.files ?? [])].find((f) =>
        f.type.startsWith("image/"),
      );
      if (!imagen) return;
      evento.preventDefault();
      setCaptura(imagen);
    }
    window.addEventListener("paste", alPegar);
    return () => window.removeEventListener("paste", alPegar);
  }, [abierto]);

  function aplicar(promesa: Promise<{ error?: string; libreta?: Libreta }>) {
    empezar(async () => {
      setError(null);
      try {
        const r = await promesa;
        if (r.error) setError(r.error);
        if (r.libreta) setLibreta(r.libreta);
      } catch {
        setError("No se pudo guardar. Intenta de nuevo.");
      }
    });
  }

  function anotarNuevo(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!texto.trim()) return;
    const fd = new FormData();
    fd.set("texto", texto);
    if (captura) fd.set("captura", captura);
    setTexto("");
    setCaptura(null);
    aplicar(anotar(fd));
  }

  if (!abierto) return null;

  const faltan = libreta ? libreta.total - libreta.hechos : 0;

  return (
    <aside
      className="fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col border-l border-neutral-200 bg-white shadow-2xl"
      aria-label="Mis pendientes"
    >
      <header className="border-b border-neutral-200 px-4 py-3">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-sm font-semibold text-neutral-900">Mis pendientes</p>
            <p className="text-xs text-neutral-500">Solo tu los ves.</p>
          </div>
          <button
            type="button"
            onClick={onCerrar}
            className="rounded-md px-2 py-1 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700"
            aria-label="Cerrar mis pendientes"
          >
            ✕
          </button>
        </div>

        {libreta && libreta.total > 0 && (
          <div className="mt-3">
            <div className="flex items-baseline justify-between text-xs text-neutral-500">
              <span>
                {libreta.hechos} de {libreta.total} hechos
                {faltan > 0 && <span> · te faltan {faltan}</span>}
              </span>
              <span className="font-semibold text-neutral-700">{libreta.porcentaje}%</span>
            </div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-neutral-200">
              <div
                className="h-full rounded-full bg-green-600 transition-[width] duration-300"
                style={{ width: `${libreta.porcentaje}%` }}
              />
            </div>
          </div>
        )}
      </header>

      <form
        onSubmit={anotarNuevo}
        onDragOver={(e) => {
          e.preventDefault();
          setArrastrando(true);
        }}
        onDragLeave={() => setArrastrando(false)}
        onDrop={(e) => {
          e.preventDefault();
          setArrastrando(false);
          const imagen = [...e.dataTransfer.files].find((f) => f.type.startsWith("image/"));
          if (imagen) setCaptura(imagen);
        }}
        className={`border-b px-4 py-3 transition-colors ${
          arrastrando ? "border-brand-300 bg-brand-50" : "border-neutral-200"
        }`}
      >
        <input
          ref={campoRef}
          name="texto"
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          maxLength={500}
          placeholder="Que te falta..."
          className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm shadow-xs focus:border-neutral-400 focus:outline-none"
        />

        {previa && captura && (
          <div className="mt-2 flex items-start gap-2 rounded-md border border-neutral-200 bg-neutral-50 p-2">
            {/* img y no next/image: es un archivo que todavia no existe en el servidor, vive
                nada mas en la memoria del navegador. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={previa} alt="Captura por anotar" className="h-14 w-auto rounded border border-neutral-200" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs text-neutral-600">{captura.name || "Recorte pegado"}</p>
              <p className="text-xs text-neutral-400">{Math.round(captura.size / 1024)} KB</p>
            </div>
            <button
              type="button"
              onClick={() => setCaptura(null)}
              className="text-xs font-medium text-neutral-500 hover:text-red-600"
            >
              Quitar
            </button>
          </div>
        )}

        <div className="mt-2 flex items-center justify-between gap-2">
          <label className="cursor-pointer text-xs font-medium text-neutral-500 hover:text-neutral-800">
            {captura ? "Cambiar captura" : "Pega una captura (Cmd+V), arrastrala o eligela"}
            <input
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const archivo = e.target.files?.[0];
                if (archivo) setCaptura(archivo);
                e.target.value = "";
              }}
            />
          </label>
          <button
            type="submit"
            disabled={enProceso || !texto.trim()}
            className="shrink-0 rounded-md bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50"
          >
            Anotar
          </button>
        </div>
      </form>

      {error && (
        <p className="border-b border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">{error}</p>
      )}

      <div className="flex-1 overflow-y-auto px-4 py-3">
        {cargando && <p className="text-sm text-neutral-500">Abriendo tu libreta...</p>}
        {libreta && libreta.pendientes.length === 0 && !cargando && (
          <p className="text-sm text-neutral-500">
            No tienes nada anotado. Lo que escribas aqui no lo ve nadie mas.
          </p>
        )}
        <ul className="space-y-2">
          {libreta?.pendientes.map((p) => (
            <Renglon
              key={p.id}
              pendiente={p}
              gente={libreta.gente}
              ocupado={enProceso}
              aplicar={aplicar}
            />
          ))}
        </ul>
      </div>
    </aside>
  );
}

function Renglon({
  pendiente: p,
  gente,
  ocupado,
  aplicar,
}: {
  pendiente: Pendiente;
  gente: { id: string; nombre: string }[];
  ocupado: boolean;
  aplicar: (promesa: Promise<{ error?: string; libreta?: Libreta }>) => void;
}) {
  const [editando, setEditando] = useState(false);
  const [borrador, setBorrador] = useState(p.texto);
  const [pasando, setPasando] = useState(false);
  const [destino, setDestino] = useState("");
  // El hilo arranca abierto cuando ya hay algo dicho: un comentario que hay que ir a buscar
  // es un comentario que nadie lee.
  const [verHilo, setVerHilo] = useState(p.comentarios.length > 0);
  const [comentario, setComentario] = useState("");
  const [verCaptura, setVerCaptura] = useState(false);

  return (
    <li className="rounded-lg border border-neutral-200 bg-white p-3">
      <div className="flex items-start gap-2.5">
        <input
          type="checkbox"
          checked={p.hecho}
          disabled={ocupado}
          onChange={(e) => aplicar(palomear(p.id, e.target.checked))}
          className="mt-0.5 h-4 w-4 shrink-0 rounded border-neutral-300 text-green-600 focus:ring-green-500"
          aria-label={p.hecho ? "Marcar como no hecho" : "Marcar como hecho"}
        />
        <div className="min-w-0 flex-1">
          {editando ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setEditando(false);
                if (borrador.trim() && borrador !== p.texto) aplicar(corregir(p.id, borrador));
              }}
            >
              <input
                value={borrador}
                onChange={(e) => setBorrador(e.target.value)}
                autoFocus
                maxLength={500}
                className="w-full rounded-md border border-neutral-300 px-2 py-1 text-sm focus:border-neutral-400 focus:outline-none"
              />
            </form>
          ) : (
            <p className={`text-sm ${p.hecho ? "text-neutral-400 line-through" : "text-neutral-800"}`}>
              {p.texto}
            </p>
          )}

          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-neutral-400">
            {p.deParteDe && <span>te lo paso {p.deParteDe}</span>}
            {p.conQuien.map((otro) => (
              <span key={otro.nombre}>
                con {otro.nombre}
                {otro.hecho ? " (ya lo hizo)" : " (le falta)"}
              </span>
            ))}
            {p.tieneImagen && (
              <button
                type="button"
                onClick={() => setVerCaptura((v) => !v)}
                className="font-medium text-brand-600 hover:underline"
              >
                {verCaptura ? "ocultar captura" : "ver captura"}
              </button>
            )}
            {p.comentarios.length > 0 && !verHilo && (
              <button
                type="button"
                onClick={() => setVerHilo(true)}
                className="font-medium text-brand-600 hover:underline"
              >
                {p.comentarios.length === 1
                  ? "1 comentario"
                  : `${p.comentarios.length} comentarios`}
              </button>
            )}
          </div>

          {verCaptura && p.tieneImagen && (
            <div className="mt-2">
              {/* unoptimized: la captura sale de la base por una ruta privada, no de una
                  carpeta publica que el optimizador pueda leer. */}
              <Image
                src={`/api/pendientes/${p.id}/imagen`}
                alt={`Captura de "${p.texto}"`}
                width={400}
                height={300}
                unoptimized
                className="h-auto w-full rounded-md border border-neutral-200"
              />
              <button
                type="button"
                onClick={() => aplicar(quitarCaptura(p.id))}
                className="mt-1 text-xs font-medium text-neutral-500 hover:text-red-600"
              >
                Quitar captura
              </button>
            </div>
          )}

          <div className="mt-2 flex flex-wrap items-center gap-3 text-xs">
            <button
              type="button"
              onClick={() => {
                setBorrador(p.texto);
                setEditando((v) => !v);
              }}
              className="font-medium text-neutral-500 hover:text-neutral-800"
            >
              {editando ? "Cancelar" : "Editar"}
            </button>
            {!p.tieneImagen && (
              <label className="cursor-pointer font-medium text-neutral-500 hover:text-neutral-800">
                Agregar captura
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const archivo = e.target.files?.[0];
                    if (!archivo) return;
                    const fd = new FormData();
                    fd.set("id", p.id);
                    fd.set("captura", archivo);
                    aplicar(cambiarCaptura(fd));
                    e.target.value = "";
                  }}
                />
              </label>
            )}
            {gente.length > 0 && (
              <button
                type="button"
                onClick={() => setPasando((v) => !v)}
                className="font-medium text-neutral-500 hover:text-neutral-800"
              >
                {pasando ? "Cancelar" : "Compartir o mandar"}
              </button>
            )}
            <button
              type="button"
              onClick={() => setVerHilo((v) => !v)}
              className="font-medium text-neutral-500 hover:text-neutral-800"
            >
              {verHilo ? "Ocultar comentarios" : "Comentar"}
            </button>
            <button
              type="button"
              onClick={() => aplicar(quitar(p.id))}
              className="font-medium text-neutral-500 hover:text-red-600"
            >
              Eliminar
            </button>
          </div>

          {verHilo && (
            <div className="mt-2 space-y-2 border-t border-neutral-100 pt-2">
              {p.comentarios.map((c) => (
                <div key={c.id} className="flex items-start gap-2 text-xs">
                  <div className="min-w-0 flex-1">
                    <p className="text-neutral-700">
                      <span className="font-semibold text-neutral-800">{c.autor}</span>{" "}
                      <span className="text-neutral-400">{cuando(c.cuando)}</span>
                    </p>
                    <p className="whitespace-pre-line text-neutral-600">{c.texto}</p>
                  </div>
                  {/* Solo los propios: lo que dijo el otro no se borra. */}
                  {c.mio && (
                    <button
                      type="button"
                      onClick={() => aplicar(quitarComentario(c.id))}
                      className="shrink-0 text-neutral-400 hover:text-red-600"
                      aria-label="Borrar mi comentario"
                    >
                      ✕
                    </button>
                  )}
                </div>
              ))}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!comentario.trim()) return;
                  aplicar(comentar(p.id, comentario));
                  setComentario("");
                }}
                className="flex items-center gap-2"
              >
                <input
                  value={comentario}
                  onChange={(e) => setComentario(e.target.value)}
                  maxLength={1000}
                  placeholder="Escribe un comentario..."
                  className="min-w-0 flex-1 rounded-md border border-neutral-300 px-2 py-1 text-xs focus:border-neutral-400 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={ocupado || !comentario.trim()}
                  className="shrink-0 rounded-md border border-neutral-300 bg-white px-2.5 py-1 text-xs font-medium text-neutral-700 disabled:opacity-50"
                >
                  Enviar
                </button>
              </form>
            </div>
          )}

          {pasando && (
            <div className="mt-2 rounded-md bg-neutral-50 p-2">
              <label className="block text-xs text-neutral-500" htmlFor={`con-${p.id}`}>
                Con quien, de esta sucursal
              </label>
              <select
                id={`con-${p.id}`}
                value={destino}
                onChange={(e) => setDestino(e.target.value)}
                className="mt-1 w-full rounded-md border border-neutral-300 px-2 py-1 text-sm"
              >
                <option value="">Elige a quien...</option>
                {gente.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.nombre}
                  </option>
                ))}
              </select>
              {/* Dos botones y no uno con menu: son dos cosas distintas y una de ellas te
                  quita la tarea de encima. Eso se escoge a proposito, no por descuido. */}
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  disabled={!destino || ocupado}
                  onClick={() => {
                    aplicar(compartir(p.id, destino));
                    setPasando(false);
                    setDestino("");
                  }}
                  className="rounded-md border border-neutral-300 bg-white px-2.5 py-1 text-xs font-medium text-neutral-700 disabled:opacity-50"
                >
                  Compartir
                </button>
                <button
                  type="button"
                  disabled={!destino || ocupado}
                  onClick={() => {
                    aplicar(mandar(p.id, destino));
                    setPasando(false);
                    setDestino("");
                  }}
                  className="rounded-md border border-neutral-300 bg-white px-2.5 py-1 text-xs font-medium text-neutral-700 disabled:opacity-50"
                >
                  Mandar
                </button>
              </div>
              <p className="mt-1.5 text-xs text-neutral-500">
                Compartir: les sale a los dos y cada quien lleva su palomita. Mandar: pasa a su
                lista y se va de la tuya.
              </p>
            </div>
          )}
        </div>
      </div>
    </li>
  );
}
