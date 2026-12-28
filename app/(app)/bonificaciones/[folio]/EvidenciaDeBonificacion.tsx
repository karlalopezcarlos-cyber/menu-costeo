"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { agregarEvidencia, borrarEvidencia } from "./actions";
import { ACEPTA } from "@/lib/bonificaciones/evidencia";

export type DocumentoDeEvidencia = {
  id: string;
  nombre: string;
  esPdf: boolean;
  cuando: string;
  quien: string;
};

/**
 * El papel con que llego la bonificacion.
 *
 * Se permite mas de uno porque una evidencia puede ser mas de una hoja, y porque el papel casi
 * siempre llega despues que la mercancia: quien recibe captura la bonificacion para que el
 * inventario no mienta, y el PDF del proveedor aparece dos dias despues.
 *
 * El archivo se abre en otra pestania y no aqui adentro: un PDF escaneado pesa megas y esta
 * pantalla se abre casi siempre nomas a corregir una cantidad.
 */
export default function EvidenciaDeBonificacion({
  folio,
  documentos,
  puedeSubir,
}: {
  folio: number;
  documentos: DocumentoDeEvidencia[];
  /** Una bonificacion borrada conserva su papel pero ya no acepta mas: no hay a que adjuntarlo. */
  puedeSubir: boolean;
}) {
  const router = useRouter();
  const [trabajando, startTrabajo] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  function subir(formData: FormData) {
    setError(null);
    startTrabajo(async () => {
      const resultado = await agregarEvidencia(folio, formData);
      if (resultado?.error) setError(resultado.error);
      else {
        if (inputRef.current) inputRef.current.value = "";
        router.refresh();
      }
    });
  }

  function borrar(documento: DocumentoDeEvidencia) {
    if (!window.confirm(`Borrar "${documento.nombre}"? Esto no se puede deshacer.`)) return;
    setError(null);
    startTrabajo(async () => {
      const resultado = await borrarEvidencia(documento.id);
      if (resultado?.error) setError(resultado.error);
      else router.refresh();
    });
  }

  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold uppercase tracking-wider text-neutral-500">Evidencia</h2>
      <div className="space-y-3 rounded-xl border border-neutral-200 bg-white p-4 shadow-sm">
        {documentos.length === 0 ? (
          <p className="text-sm text-neutral-400">
            Todavia no hay papel guardado para esta bonificacion.
          </p>
        ) : (
          <ul className="divide-y divide-neutral-100">
            {documentos.map((documento) => (
              <li key={documento.id} className="flex flex-wrap items-center gap-3 py-2">
                <a
                  href={`/api/bonificaciones/documento/${documento.id}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-sm font-medium text-neutral-700 hover:underline"
                >
                  {documento.esPdf ? "PDF" : "Foto"} · {documento.nombre}
                </a>
                <span className="text-xs text-neutral-400">
                  {documento.quien} · {documento.cuando}
                </span>
                <button
                  type="button"
                  onClick={() => borrar(documento)}
                  disabled={trabajando}
                  className="ml-auto rounded-md px-2 py-1 text-xs font-medium text-neutral-400 transition-colors hover:bg-red-50 hover:text-red-600 disabled:opacity-40"
                >
                  Borrar
                </button>
              </li>
            ))}
          </ul>
        )}

        {puedeSubir && (
        <form action={subir} className="flex flex-wrap items-center gap-3">
          <input
            ref={inputRef}
            name="evidencia"
            type="file"
            accept={ACEPTA}
            required
            className="rounded-md border border-neutral-200 px-3 py-1.5 text-sm file:mr-3 file:rounded file:border-0 file:bg-neutral-100 file:px-2 file:py-1 file:text-xs"
          />
          <button
            type="submit"
            disabled={trabajando}
            className="rounded-md border border-neutral-200 bg-white px-3 py-2 text-sm font-medium text-neutral-700 transition-colors hover:bg-neutral-50 disabled:opacity-60"
          >
            {trabajando ? "Subiendo..." : "Subir evidencia"}
          </button>
        </form>
        )}

        {error && (
          <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        )}
      </div>
    </section>
  );
}
