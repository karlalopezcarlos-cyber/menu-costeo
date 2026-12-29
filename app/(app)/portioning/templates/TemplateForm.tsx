"use client";

import { leerOrigen, valorDeOrigen } from "@/lib/transformaciones/origen";
import SearchableSelect, { type ComboOption } from "@/app/(app)/_components/SearchableSelect";
import type { MezclaDeTransformacion } from "@/lib/transformation-options";
import { useActionState, useMemo, useState } from "react";
import Link from "next/link";
import { blockEnterSubmit } from "@/lib/ui/block-enter-submit";
import { resolveRefQtyPerUnit, type TransformationProduct } from "@/lib/transformations";
import type { TemplateState } from "./actions";

const initialState: TemplateState = {};

export type TemplateValues = {
  name: string;
  /** Lo que entra, codificado: `producto:<id>` o `mezcla:<id>`. */
  origen: string;
  outputs: { productId: string; refQtyPerUnit: string }[];
};

type Fila = { key: string; productId: string; ref: string };

function nuevaFila(productId = "", ref = ""): Fila {
  return { key: Math.random().toString(36).slice(2), productId, ref };
}

export default function TemplateForm({
  action,
  products,
  mezclas,
  values,
  submitLabel,
}: {
  action: (prev: TemplateState | undefined, formData: FormData) => Promise<TemplateState>;
  products: TransformationProduct[];
  /** Las mezclas (subrecetas) que tambien pueden entrar. */
  mezclas: MezclaDeTransformacion[];
  values?: TemplateValues;
  submitLabel: string;
}) {
  const [state, formAction, pending] = useActionState(action, initialState);
  const [sourceId, setSourceId] = useState(values?.origen ?? "");
  const [rows, setRows] = useState<Fila[]>(
    values?.outputs.length
      ? values.outputs.map((o) => nuevaFila(o.productId, o.refQtyPerUnit))
      : [nuevaFila()],
  );
  const [name, setName] = useState(values?.name ?? "");
  const [nombreTocado, setNombreTocado] = useState(Boolean(values?.name));
  const [verTodos, setVerTodos] = useState(false);

  /**
   * Que productos se pueden meter en una plantilla: los de las categorias marcadas como que se
   * transforman, mas los de proceso, que son justo lo que sale de transformar.
   *
   * Mientras nadie marque una sola categoria se ofrecen todos: una organizacion que apenas
   * empieza no se puede quedar con el selector vacio sin entender por que.
   */
  const hayCategoriasMarcadas = useMemo(
    () => products.some((p) => p.isTransformable),
    [products],
  );
  const elegibles = useMemo(() => {
    if (verTodos || !hayCategoriasMarcadas) return products;
    const puestos = new Set(rows.map((r) => r.productId).filter(Boolean));
    const yaElegido = leerOrigen(values?.origen ?? "");
    if (yaElegido?.tipo === "producto") puestos.add(yaElegido.id);
    return products.filter((p) => p.isTransformable || p.isProcessed || puestos.has(p.id));
  }, [products, verTodos, hayCategoriasMarcadas, rows, values?.origen]);

  const porId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);

  /**
   * Lo que se puede elegir, para el buscador.
   *
   * Las mezclas van primero y marcadas: son pocas y son lo nuevo, y con el catalogo entero
   * debajo se perderian. La linea chica lleva la categoria, y el buscador tambien busca ahi,
   * asi que teclear "pollo" o "abarrotes" filtra aunque el nombre no lo diga.
   *
   * No hay filtro previo que valga: ninguna organizacion ha marcado una sola categoria como
   * transformable --0 de 28 en THUNDER WINGS-- asi que el recorte por categoria nunca entra y
   * la lista eran los 352 productos completos, cuentas de gasto incluidas. Lo que lo arregla
   * es poder teclear.
   */
  const opcionesDeEntrada = useMemo<ComboOption[]>(
    () => [
      ...mezclas.map((m) => ({
        id: valorDeOrigen("mezcla", m.id),
        label: m.name,
        hint: m.costeable ? "Mezcla (subreceta)" : "Mezcla · sin costo, revisa su receta",
      })),
      ...elegibles.map((p) => ({
        id: valorDeOrigen("producto", p.id),
        label: p.name,
        hint: [p.categoryName, p.isProcessed ? "de proceso" : null].filter(Boolean).join(" · "),
      })),
    ],
    [mezclas, elegibles],
  );

  /** Lo que puede salir: productos nada mas, y nunca el mismo que entro. */
  const opcionesDeSalida = useMemo<ComboOption[]>(() => {
    const entra = sourceId ? leerOrigen(sourceId) : null;
    const fuera = entra?.tipo === "producto" ? entra.id : null;
    return elegibles
      .filter((p) => p.id !== fuera)
      .map((p) => ({
        id: p.id,
        label: p.name,
        hint: [
          p.categoryName,
          p.portionQty ? `${p.portionQty} ${p.portionUnit ?? ""}`.trim() : null,
        ]
          .filter(Boolean)
          .join(" · "),
      }));
  }, [elegibles, sourceId]);

  /** Lo que entra, venga de un producto o de una mezcla: aqui solo se usa para el nombre. */
  const source = useMemo(() => {
    const elegido = sourceId ? leerOrigen(sourceId) : null;
    if (!elegido) return undefined;
    return elegido.tipo === "mezcla"
      ? mezclas.find((m) => m.id === elegido.id)
      : porId.get(elegido.id);
  }, [sourceId, mezclas, porId]);

  /** El nombre se arma solo mientras nadie lo escriba: "CAMARON -> CAMARON LIMPIO". */
  const nombreSugerido = useMemo(() => {
    if (!source) return "";
    const salidas = rows
      .map((r) => porId.get(r.productId)?.name)
      .filter((n): n is string => Boolean(n));
    if (salidas.length === 0) return "";
    return `${source.name} → ${salidas.join(" + ")}`;
  }, [source, rows, porId]);

  const nombreFinal = nombreTocado ? name : nombreSugerido;

  return (
    <form
      action={formAction}
      onKeyDown={blockEnterSubmit}
      className="space-y-4 rounded-xl border border-neutral-200 bg-white p-5 shadow-sm"
    >
      <div className="space-y-1">
        <label htmlFor="sourceProductId" className="text-sm font-medium text-neutral-700">
          Que entra
        </label>
        <SearchableSelect
          id="sourceProductId"
          name="sourceProductId"
          options={opcionesDeEntrada}
          value={sourceId}
          onChange={setSourceId}
          placeholder="Teclea el producto o la mezcla..."
        />
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <div>
            <label className="text-sm font-medium text-neutral-700">Que sale</label>
            <p className="text-xs text-neutral-500">
              Elige el producto en la lista. Si de la misma tanda salen varios (porciones de 20 g
              y de 40 g), agrega un renglon por cada uno.
            </p>
            <p className="text-xs text-neutral-500">
              ¿No esta CAMARON LIMPIO o CAMARON 20 G en la lista? Se dan de alta primero en{" "}
              <Link
                href="/portioning/portions/new"
                className="font-medium text-brand-600 underline-offset-2 hover:underline"
              >
                Productos de proceso
              </Link>
              : son productos cuyo costo lo pone la transformacion, no una compra.
            </p>
          </div>
          <div className="flex items-center gap-3">
            {hayCategoriasMarcadas && !verTodos && (
              <button
                type="button"
                onClick={() => setVerTodos(true)}
                className="text-xs text-neutral-500 hover:underline"
              >
                ¿No esta el producto? Ver todo el catalogo
              </button>
            )}
            <button
              type="button"
              onClick={() => setRows((prev) => [...prev, nuevaFila()])}
              className="rounded-md border border-neutral-200 bg-white px-3 py-1.5 text-xs font-medium text-neutral-700 shadow-xs transition-colors hover:border-neutral-300 hover:bg-neutral-50"
            >
              + Agregar salida
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2 pt-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-400">
          <span className="flex-1">Producto que sale</span>
          <span className="w-28">Lleva c/u</span>
          <span className="w-10" />
          {rows.length > 1 && <span className="w-12" />}
        </div>

        {rows.map((row) => {
          const output = row.productId ? porId.get(row.productId) : undefined;
          const sugerida =
            source && output ? resolveRefQtyPerUnit(source.baseUnit, output) : null;
          return (
            <div key={row.key} className="flex items-center gap-2">
              <div className="flex-1">
                <SearchableSelect
                  name="outputProductId"
                  options={opcionesDeSalida}
                  value={row.productId}
                  onChange={(id) =>
                    setRows((prev) =>
                      prev.map((r) => (r.key === row.key ? { ...r, productId: id } : r)),
                    )
                  }
                  placeholder="Teclea el producto que sale..."
                />
              </div>
              <div className="flex items-center gap-1">
                <input
                  name="outputRefQty"
                  type="number"
                  step="any"
                  min="0"
                  value={row.ref}
                  onChange={(e) =>
                    setRows((prev) =>
                      prev.map((r) => (r.key === row.key ? { ...r, ref: e.target.value } : r)),
                    )
                  }
                  placeholder={sugerida ? sugerida.toDecimalPlaces(6).toString() : "lo de la ficha"}
                  className="w-28 rounded-md border border-neutral-200 px-2 py-2 text-sm"
                  title="Cuanto del producto que entra lleva cada unidad de salida"
                />
                <span className="w-10 text-xs text-neutral-400">{source?.baseUnitLabel ?? ""}</span>
              </div>
              {rows.length > 1 && (
                <button
                  type="button"
                  onClick={() => setRows((prev) => prev.filter((r) => r.key !== row.key))}
                  className="text-xs text-neutral-400 hover:text-red-600"
                >
                  Quitar
                </button>
              )}
            </div>
          );
        })}
        <p className="text-xs text-neutral-500">
          Lo de la derecha es cuanto del producto que entra lleva cada unidad que sale. Dejalo
          vacio y se usa el de la ficha; aqui solo se captura si esta plantilla usa otro. Las
          cantidades del dia nunca se guardan en la plantilla: esas cambian cada vez.
        </p>
      </div>

      <div className="space-y-1">
        <label htmlFor="name" className="text-sm font-medium text-neutral-700">
          Nombre de la plantilla
        </label>
        <input
          id="name"
          name="name"
          required
          value={nombreFinal}
          onChange={(e) => {
            setNombreTocado(true);
            setName(e.target.value);
          }}
          placeholder="CAMARON → CAMARON LIMPIO"
          className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
        />
        <p className="text-xs text-neutral-500">
          Se arma solo con lo que elegiste; cambialo si prefieres otro.
        </p>
      </div>

      {state?.error && <p className="text-sm text-red-600">{state.error}</p>}

      <div className="flex items-center gap-3 pt-1">
        <button
          type="submit"
          disabled={pending}
          className="rounded-md bg-neutral-900 px-3.5 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-neutral-800 disabled:opacity-50"
        >
          {pending ? "Guardando..." : submitLabel}
        </button>
        <Link href="/portioning/templates" className="text-sm text-neutral-500 hover:underline">
          Cancelar
        </Link>
      </div>
    </form>
  );
}
