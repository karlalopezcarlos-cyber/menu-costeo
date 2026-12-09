import Link from "next/link";
import { requirePanelContext } from "@/lib/tenant";
import ImportRecipesForm from "./ImportRecipesForm";

export const metadata = { title: "Carga masiva de recetas" };

export default async function ImportRecipesPage() {
  await requirePanelContext("RECIPES");

  return (
    <div className="max-w-3xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-neutral-200 pb-5">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-brand-500">Recetas</p>
          <h1 className="mt-1.5 text-2xl font-semibold tracking-tight text-neutral-900">Carga masiva</h1>
          <p className="mt-1 text-sm text-neutral-500">
            Da de alta tu recetario completo desde un Excel: platillos vendibles y subrecetas en
            el mismo archivo. Esto crea el encabezado de cada receta, no sus ingredientes.
          </p>
        </div>
        <Link
          href="/recipes"
          className="text-sm font-medium text-neutral-500 transition-colors hover:text-brand-600"
        >
          Volver al recetario
        </Link>
      </div>

      <ImportRecipesForm />
    </div>
  );
}
