"use client";

import { useState } from "react";
import { useFormStatus } from "react-dom";
import SearchableSelect, { type ComboOption } from "@/app/(app)/_components/SearchableSelect";
import Girando from "@/app/(app)/_components/Girando";

/**
 * El campo para decir a que receta corresponde un nombre del punto de venta.
 *
 * Era un <select> pelon con el catalogo entero adentro: cientos de renglones en orden
 * alfabetico, sin poder teclear. Para encontrar "P. TRIBU 36 ALITAS" habia que bajarle a mano
 * pasando por todas las botellas. Con cinco nombres por resolver, eso son cinco expediciones.
 *
 * Ahora es el mismo buscador que ya se usa en compras, mermas y requisiciones: se teclea, se
 * filtra, y se elige con el teclado sin soltar las manos.
 *
 * Y cuando el nombre del punto de venta es igual --o casi-- al de una receta, viene ya
 * escogida. Es el caso comun: Soft manda "MALTEADA CHOCOLATE" y la receta se llama "MALTEADA
 * CHOCOLATE". La sugerencia se VE en el campo y se puede cambiar antes de dar Vincular, que es
 * el unico clic que guarda algo; preseleccionar sin que se note seria ponerle a alguien una
 * respuesta que no dio.
 */
export default function VincularConBuscador({
  action,
  opciones,
  sugerencia,
  cuantas,
}: {
  action: (formData: FormData) => void | Promise<void>;
  opciones: ComboOption[];
  /** Id de la receta que se parece por el nombre, si hay una. */
  sugerencia: string | null;
  /** Cuantos renglones del archivo se vinculan de un golpe con este nombre. */
  cuantas: number;
}) {
  const [recipeId, setRecipeId] = useState(sugerencia ?? "");

  return (
    <form action={action} className="flex flex-wrap items-start gap-2">
      <div className="min-w-[17rem] flex-1">
        <SearchableSelect
          name="recipeId"
          options={opciones}
          value={recipeId}
          onChange={setRecipeId}
          placeholder="Teclea el nombre del platillo..."
        />
        {sugerencia !== null && recipeId === sugerencia && (
          <p className="mt-1 text-xs text-neutral-500">
            Te la escogimos por el nombre. Si no es, cambiala antes de vincular.
          </p>
        )}
      </div>
      <Boton habilitado={recipeId !== ""} cuantas={cuantas} />
    </form>
  );
}

/**
 * Aparte para poder usar useFormStatus, que solo funciona dentro del <form>. Apagado mientras
 * no haya receta escogida: el <select> de antes lo cuidaba con `required`, y un campo oculto no
 * se valida solo, asi que sin esto el boton mandaria vacio y el servidor contestaria con un
 * error que no hacia falta provocar.
 */
function Boton({ habilitado, cuantas }: { habilitado: boolean; cuantas: number }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={!habilitado || pending}
      className="rounded-md bg-neutral-900 px-3 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-neutral-800 disabled:opacity-40"
    >
      <span className="inline-flex items-center gap-2">
        {pending && <Girando />}
        {pending ? "Vinculando..." : `Vincular${cuantas > 1 ? ` las ${cuantas}` : ""}`}
      </span>
    </button>
  );
}
