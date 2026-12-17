"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { UNIT_LABELS, type UnitValue } from "@/lib/units";
import RecipeIngredientsTable, { type IngredientRow } from "./RecipeIngredientsTable";
import AddRecipeItemForm, { type RenglonCapturado } from "./AddRecipeItemForm";
import {
  guardarCambiosDeReceta,
  ventasQueDependenDeLaReceta,
  type CambiosDeReceta,
} from "../actions";

type Option = { id: string; name: string; baseUnit?: UnitValue; yieldUnit?: UnitValue };
type Captura = RenglonCapturado & { key: string };
type Ventas = Awaited<ReturnType<typeof ventasQueDependenDeLaReceta>>;

function refDeFila(row: IngredientRow): string {
  return row.isSubRecipe ? `subrecipe:${row.subRecipeId}` : `product:${row.productId}`;
}

function fecha(iso: string | null): string {
  if (!iso) return "";
  const [a, m, d] = iso.split("-");
  return `${d}/${m}/${a}`;
}

/**
 * El borrador de la receta.
 *
 * Antes cada ingrediente se escribia solo: al soltar Agregar, o la ✕, el cambio ya estaba en la
 * base. Como Fondo no guarda el descuento de inventario de cada venta sino que lo recalcula con
 * la receta de hoy cada vez que alguien abre una pantalla, ese clic movia de inmediato el
 * consumo y el costo teorico de TODAS las ventas pasadas del platillo. No habia donde
 * arrepentirse, y una receta a medio capturar contaba como receta buena mientras se terminaba.
 *
 * Aqui los cambios se juntan sin tocar la base y se aplican todos juntos con Guardar. Eso es lo
 * que permite avisar antes, no despues, de que el platillo ya tiene ventas.
 */
export default function EditorDeIngredientes({
  recipeId,
  rows,
  recipeYieldQty,
  recipeYieldUnit,
  products,
  subRecipeOptions,
}: {
  recipeId: string;
  rows: IngredientRow[];
  recipeYieldQty: string;
  recipeYieldUnit: UnitValue;
  products: Option[];
  subRecipeOptions: Option[];
}) {
  const router = useRouter();
  const [capturas, setCapturas] = useState<Captura[]>([]);
  const [quitados, setQuitados] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<null | "revisando" | "guardando">(null);
  const [ventas, setVentas] = useState<Ventas | null>(null);
  const [alcance, setAlcance] = useState<"desde" | "todo">("desde");
  const [desde, setDesde] = useState(() => new Date().toLocaleDateString("en-CA"));

  const { filas, payload, cuenta } = useMemo(() => {
    // La ultima captura de un mismo ingrediente gana: volver a capturarlo es como se edita una
    // cantidad, igual que antes.
    const porRef = new Map<string, Captura>();
    for (const c of capturas) porRef.set(`${c.componentType}:${c.refId}`, c);

    const emparejadas = new Set<string>();
    const existentes: IngredientRow[] = rows.map((row) => {
      const ref = refDeFila(row);
      const captura = porRef.get(ref);
      if (captura) {
        emparejadas.add(ref);
        const unidadNueva = UNIT_LABELS[captura.unit];
        const mismo = captura.quantity === row.quantity && unidadNueva === row.unitLabel;
        if (!mismo) {
          return {
            ...row,
            pendiente: "cambiado" as const,
            cantidadAnterior: `${row.quantity} ${row.unitLabel}`,
            quantity: captura.quantity,
            unitLabel: unidadNueva,
          };
        }
      }
      if (quitados.includes(row.id)) return { ...row, pendiente: "quitado" as const };
      return row;
    });

    const nuevas: IngredientRow[] = capturas
      .filter((c) => !emparejadas.has(`${c.componentType}:${c.refId}`))
      .map((c) => ({
        id: `pendiente:${c.key}`,
        label: c.label,
        isSubRecipe: c.componentType === "subrecipe",
        subRecipeId: c.componentType === "subrecipe" ? c.refId : null,
        productId: c.componentType === "product" ? c.refId : null,
        categoryName: null,
        quantity: c.quantity,
        unitLabel: UNIT_LABELS[c.unit],
        unitCost: null,
        unitCostValue: null,
        lineCost: null,
        lineCostValue: null,
        latestPurchaseFolio: null,
        pendiente: "nuevo" as const,
      }));

    const todas = [...existentes, ...nuevas];
    const conCambio = todas.filter((f) => f.pendiente).length;

    // Una captura identica a lo que ya decia el renglon no es un cambio: no se manda.
    const agregar = [...porRef.values()]
      .filter((c) => {
        const row = rows.find((r) => refDeFila(r) === `${c.componentType}:${c.refId}`);
        if (!row) return true;
        return !(c.quantity === row.quantity && UNIT_LABELS[c.unit] === row.unitLabel);
      })
      .map((c) => ({
        componentType: c.componentType,
        refId: c.refId,
        quantity: c.quantity,
        unit: c.unit,
      }));

    return {
      filas: todas,
      cuenta: conCambio,
      payload: { agregar, quitar: quitados } satisfies CambiosDeReceta,
    };
  }, [rows, capturas, quitados]);

  const hayCambios = cuenta > 0;

  /**
   * Como parte la fecha elegida las ventas que ya existen. Misma regla que el servidor: la foto
   * vale para lo ANTERIOR a esa fecha, asi que una venta del dia elegido ya cuenta como nueva.
   */
  const reparto = useMemo(() => {
    if (!ventas) return { antes: 0, despues: 0 };
    let antes = 0;
    let despues = 0;
    for (const dia of ventas.fechas) {
      if (dia.fecha < desde) antes += dia.renglones;
      else despues += dia.renglones;
    }
    return { antes, despues };
  }, [ventas, desde]);

  // Un borrador vive solo en la pantalla: si te vas, se pierde. Mas vale avisar.
  useEffect(() => {
    if (!hayCambios) return;
    const avisar = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", avisar);
    return () => window.removeEventListener("beforeunload", avisar);
  }, [hayCambios]);

  function agregar(renglon: RenglonCapturado) {
    setError(null);
    const ref = `${renglon.componentType}:${renglon.refId}`;
    const yaEstaba = rows.find((r) => refDeFila(r) === ref);
    // Capturar de nuevo algo que estaba marcado para quitarse lo rescata.
    if (yaEstaba) setQuitados((prev) => prev.filter((id) => id !== yaEstaba.id));
    setCapturas((prev) => [
      ...prev.filter((c) => `${c.componentType}:${c.refId}` !== ref),
      { ...renglon, key: `${ref}:${Date.now()}` },
    ]);
  }

  function quitar(row: IngredientRow) {
    setError(null);
    const ref = refDeFila(row);
    setCapturas((prev) => prev.filter((c) => `${c.componentType}:${c.refId}` !== ref));
    setQuitados((prev) => (prev.includes(row.id) ? prev : [...prev, row.id]));
  }

  function deshacer(row: IngredientRow) {
    setError(null);
    if (row.id.startsWith("pendiente:")) {
      const key = row.id.slice("pendiente:".length);
      setCapturas((prev) => prev.filter((c) => c.key !== key));
      return;
    }
    const ref = refDeFila(row);
    setCapturas((prev) => prev.filter((c) => `${c.componentType}:${c.refId}` !== ref));
    setQuitados((prev) => prev.filter((id) => id !== row.id));
  }

  function descartarTodo() {
    setCapturas([]);
    setQuitados([]);
    setError(null);
    setVentas(null);
  }

  async function pedirGuardar() {
    setError(null);
    setOcupado("revisando");
    try {
      const resumen = await ventasQueDependenDeLaReceta(recipeId);
      setOcupado(null);
      if (resumen.hay) {
        setVentas(resumen);
        return;
      }
      await aplicar();
    } catch {
      setOcupado(null);
      setError("No se pudo revisar si este platillo ya tiene ventas. Intenta de nuevo.");
    }
  }

  async function aplicar(recalcularDesde: string | null = null) {
    setVentas(null);
    setOcupado("guardando");
    try {
      const resultado = await guardarCambiosDeReceta(recipeId, payload, recalcularDesde);
      setOcupado(null);
      if (resultado.error) {
        setError(resultado.error);
        return;
      }
      setCapturas([]);
      setQuitados([]);
      router.refresh();
    } catch {
      setOcupado(null);
      setError("No se pudieron guardar los cambios. Intenta de nuevo.");
    }
  }

  return (
    <div className="space-y-4">
      <RecipeIngredientsTable
        recipeId={recipeId}
        rows={filas}
        onQuitar={quitar}
        onDeshacer={deshacer}
      />

      <AddRecipeItemForm
        recipeYieldQty={recipeYieldQty}
        recipeYieldUnit={recipeYieldUnit}
        products={products}
        subRecipeOptions={subRecipeOptions}
        onAgregar={agregar}
      />

      <div
        className={`sticky bottom-4 z-20 flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 shadow-sm ${
          hayCambios ? "border-amber-300 bg-amber-50" : "border-neutral-200 bg-white"
        }`}
      >
        <div className="min-w-0">
          <p className="text-sm font-medium text-neutral-800">
            {hayCambios
              ? `${cuenta} ${cuenta === 1 ? "cambio sin guardar" : "cambios sin guardar"}`
              : "No hay cambios por guardar"}
          </p>
          <p className="text-xs text-neutral-500">
            {hayCambios
              ? "La receta no cambia hasta que le des a Guardar. El costo de los renglones nuevos aparece una vez guardados."
              : "Agrega, cambia o quita ingredientes y despues guarda."}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {hayCambios && (
            <button
              type="button"
              onClick={descartarTodo}
              disabled={ocupado !== null}
              className="rounded-md border border-neutral-300 bg-white px-3.5 py-2 text-sm font-medium text-neutral-700 transition-colors hover:bg-neutral-50 disabled:opacity-50"
            >
              Descartar
            </button>
          )}
          <button
            type="button"
            onClick={pedirGuardar}
            disabled={!hayCambios || ocupado !== null}
            className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-neutral-800 disabled:opacity-50"
          >
            {ocupado === "revisando" ? "Revisando..." : ocupado === "guardando" ? "Guardando..." : "Guardar"}
          </button>
        </div>
      </div>

      {error && (
        <p className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>
      )}

      {ventas && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-900/40 p-4">
          <div className="w-full max-w-lg space-y-4 rounded-xl border border-neutral-200 bg-white p-5 shadow-lg">
            <h2 className="text-base font-semibold text-neutral-900">
              Este platillo ya tiene ventas registradas
            </h2>

            <div className="space-y-3 text-sm text-neutral-700">
              <p>
                Hay <strong>{ventas.renglones.toLocaleString("es-MX")}</strong>{" "}
                {ventas.renglones === 1 ? "venta registrada" : "ventas registradas"} (
                {ventas.unidades.toLocaleString("es-MX")}{" "}
                {ventas.unidades === 1 ? "unidad" : "unidades"})
                {ventas.desde && ventas.hasta && (
                  <>
                    {" "}
                    entre el <strong>{fecha(ventas.desde)}</strong> y el{" "}
                    <strong>{fecha(ventas.hasta)}</strong>
                  </>
                )}
                {ventas.sucursales > 1 && <> en {ventas.sucursales} sucursales</>}.
              </p>

              {ventas.porSubreceta && (
                <p>
                  No son solo de este renglon: tambien cuentan los platillos que lo llevan como
                  subreceta ({ventas.platillos.join(", ")}).
                </p>
              )}

              <p className="font-medium text-neutral-800">
                ¿Desde cuando quieres que mande la receta nueva?
              </p>

              <label className="flex cursor-pointer gap-3 rounded-md border border-neutral-200 p-3 hover:bg-neutral-50">
                <input
                  type="radio"
                  name="alcance"
                  className="mt-0.5"
                  checked={alcance === "desde"}
                  onChange={() => setAlcance("desde")}
                />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium text-neutral-800">De esta fecha en adelante</span>
                  <input
                    type="date"
                    value={desde}
                    onChange={(e) => setDesde(e.target.value)}
                    onClick={() => setAlcance("desde")}
                    className="mt-2 rounded-md border border-neutral-300 px-2.5 py-1.5 text-sm"
                  />
                  <span className="mt-2 block text-[13px] text-neutral-500">
                    Lo anterior se queda con la receta que tenia. {reparto.antes === 0
                      ? "Con esta fecha no se queda ninguna venta fuera."
                      : `Se recalculan ${reparto.despues.toLocaleString("es-MX")} de ${ventas.renglones.toLocaleString("es-MX")} ventas; las otras ${reparto.antes.toLocaleString("es-MX")} no se mueven.`}
                  </span>
                </span>
              </label>

              <label className="flex cursor-pointer gap-3 rounded-md border border-neutral-200 p-3 hover:bg-neutral-50">
                <input
                  type="radio"
                  name="alcance"
                  className="mt-0.5"
                  checked={alcance === "todo"}
                  onChange={() => setAlcance("todo")}
                />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium text-neutral-800">Todo el historial</span>
                  <span className="mt-1 block text-[13px] text-neutral-500">
                    Las {ventas.renglones.toLocaleString("es-MX")} ventas se recalculan con la
                    receta nueva, incluidas las de meses ya cerrados. Es lo correcto cuando la
                    receta siempre estuvo mal.
                  </span>
                </span>
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setVentas(null)}
                className="rounded-md border border-neutral-300 bg-white px-3.5 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => aplicar(alcance === "desde" ? desde : null)}
                disabled={alcance === "desde" && !desde}
                className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-neutral-800 disabled:opacity-50"
              >
                Guardar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
