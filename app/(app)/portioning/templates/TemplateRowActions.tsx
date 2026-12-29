"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { deleteTransformationTemplate } from "./actions";

/**
 * Lo que se le puede hacer a una plantilla desde la lista.
 *
 * "Editar" esta escrito aunque el nombre de la plantilla YA lleve al mismo lugar: ese enlace se
 * ve exactamente igual que texto normal --negro, sin subrayar hasta que le pasas encima-- y
 * nadie adivina que se puede apretar. Karla pidio "que se puedan editar las plantillas"
 * teniendo la pantalla de edicion completa desde hace meses; eso no es una funcion que falte,
 * es una que no se ve. Al lado de "Borrar" ya no hay que adivinarla.
 */
export default function TemplateRowActions({
  templateId,
  name,
}: {
  templateId: string;
  name: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex items-center justify-end gap-3">
        <Link
          href={`/portioning/templates/${templateId}/edit`}
          className="text-xs font-medium text-neutral-500 transition-colors hover:text-brand-600"
        >
          Editar
        </Link>
        <button
          type="button"
          disabled={pending}
          onClick={() => {
            if (
              !confirm(
                `¿Borrar la plantilla "${name}"? Las transformaciones ya registradas no se tocan; solo deja de prellenarse.`,
              )
            ) {
              return;
            }
            setError(null);
            startTransition(async () => {
              const resultado = await deleteTransformationTemplate(templateId);
              if (resultado?.error) setError(resultado.error);
              else router.refresh();
            });
          }}
          className="text-xs text-neutral-400 transition-colors hover:text-red-600 disabled:opacity-50"
        >
          {pending ? "Borrando..." : "Borrar"}
        </button>
      </div>
      {error && (
        <p className="max-w-xs rounded-md border border-red-200 bg-red-50 px-2 py-1 text-left text-xs text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}
