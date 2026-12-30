"use client";

import { useActionState } from "react";
import { agregarEvidencia, borrarNotaDeCredito } from "./actions";
import BotonDeEnvio from "@/app/(app)/_components/BotonDeEnvio";
import { ACEPTA } from "@/lib/evidencia";

export function SubirEvidencia({ folio }: { folio: number }) {
  const [estado, formAction] = useActionState(agregarEvidencia, undefined);
  return (
    <form action={formAction} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="folio" value={folio} />
      <input
        name="evidencia"
        type="file"
        accept={ACEPTA}
        required
        className="rounded-md border border-neutral-200 px-3 py-1.5 text-sm file:mr-3 file:rounded file:border-0 file:bg-neutral-100 file:px-2 file:py-1 file:text-xs"
      />
      <BotonDeEnvio trabajando="Subiendo..." aviso="Ya va.">
        Agregar hoja
      </BotonDeEnvio>
      {estado?.error && <span className="text-sm text-red-700">{estado.error}</span>}
    </form>
  );
}

export function BorrarNota({ folio, etiqueta }: { folio: number; etiqueta: string }) {
  const [estado, formAction] = useActionState(borrarNotaDeCredito, undefined);
  return (
    <form
      action={formAction}
      onSubmit={(e) => {
        // Una nota de credito toca inventario Y saldo del proveedor: borrarla mueve las dos
        // cosas. Por eso se pregunta, y por eso la pregunta dice que es lo que se deshace.
        if (
          !confirm(
            `Se borra ${etiqueta} completa: sus renglones, su evidencia y su bitacora. ` +
              "La mercancia vuelve al inventario y el proveedor vuelve a quedar debiendose " +
              "ese dinero. No se puede deshacer.",
          )
        ) {
          e.preventDefault();
        }
      }}
    >
      <input type="hidden" name="folio" value={folio} />
      <BotonDeEnvio
        trabajando="Borrando..."
        aviso="Ya va."
        className="rounded-md border border-red-200 bg-white px-3.5 py-2 text-sm font-medium text-red-700 shadow-sm transition-colors hover:bg-red-50 disabled:opacity-60"
      >
        Borrar nota
      </BotonDeEnvio>
      {estado?.error && (
        <p className="mt-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {estado.error}
        </p>
      )}
    </form>
  );
}
