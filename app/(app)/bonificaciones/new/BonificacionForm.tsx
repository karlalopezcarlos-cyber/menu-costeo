"use client";

import { useActionState, useMemo, useState } from "react";
import Decimal from "decimal.js";
import { createBonificacion } from "../actions";
import BotonDeEnvio from "@/app/(app)/_components/BotonDeEnvio";
import SearchableSelect, { type ComboOption } from "@/app/(app)/_components/SearchableSelect";
import SelectorDeAlmacen from "@/app/(app)/_components/SelectorDeAlmacen";
import PresentationQuantityInput, {
  type PresentationOption,
} from "@/app/(app)/_components/PresentationQuantityInput";
import type { AlmacenParaCapturar } from "@/lib/almacenes/captura";
import { ACEPTA } from "@/lib/bonificaciones/evidencia";
import { todayDateInputValue } from "@/lib/date-inputs";
import { formatMoney } from "@/lib/format";
import { UNIT_LABELS, type UnitValue } from "@/lib/units";

export type ProductoParaBonificar = {
  id: string;
  name: string;
  baseUnit: UnitValue;
  categoryName: string | null;
  presentationUnitLabel: string | null;
  presentationUnitQty: string | null;
  presentations: PresentationOption[];
};

/**
 * Un renglon en pantalla.
 *
 * `quantity` SIEMPRE esta en la unidad base del producto: es lo que devuelve
 * PresentationQuantityInput. Por eso el renglon no lleva su propia unidad, y por eso el precio
 * que se teclea es por unidad base -- que ademas es como viene el ultimo costo registrado. Se
 * eligio asi a proposito: con dos unidades en juego (la de la presentacion y la base) cada
 * cuenta de esta pantalla tendria una conversion encima, y ahi es donde nacen los errores de un
 * centavo que despues nadie encuentra.
 */
type Renglon = {
  key: number;
  productId: string;
  warehouseId: string;
  /** En la unidad base del producto. */
  quantity: string;
  presentationLabel: string;
  /** Por unidad base. Arranca del ultimo costo registrado y se puede corregir. */
  unitCost: string;
  comment: string;
};

let siguienteKey = 1;
const renglonVacio = (warehouseId: string): Renglon => ({
  key: siguienteKey++,
  productId: "",
  warehouseId,
  quantity: "",
  presentationLabel: "",
  unitCost: "",
  comment: "",
});

export default function BonificacionForm({
  almacenes,
  folioSugerido,
  products,
  suppliers,
  ultimoCosto,
}: {
  almacenes: AlmacenParaCapturar[];
  folioSugerido: string;
  products: ProductoParaBonificar[];
  suppliers: { id: string; name: string }[];
  /** productId -> ultimo costo registrado por unidad base, en texto. */
  ultimoCosto: Record<string, string>;
}) {
  const porOmision = almacenes.find((a) => a.esElPorOmision) ?? almacenes[0];
  const almacenInicial = porOmision?.id ?? "";

  const [estado, formAction] = useActionState(createBonificacion, undefined);
  const [renglones, setRenglones] = useState<Renglon[]>([renglonVacio(almacenInicial)]);

  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const opcionesDeProducto: ComboOption[] = useMemo(
    () =>
      products.map((p) => ({
        id: p.id,
        label: p.name,
        hint: p.categoryName ?? undefined,
      })),
    [products],
  );

  function cambiar(key: number, cambios: Partial<Renglon>) {
    setRenglones((previo) => previo.map((r) => (r.key === key ? { ...r, ...cambios } : r)));
  }

  /** Al elegir producto se prellena el precio con su ultimo costo registrado. */
  function elegirProducto(key: number, productId: string) {
    cambiar(key, {
      productId,
      unitCost: ultimoCosto[productId] ?? "",
      quantity: "",
      presentationLabel: "",
    });
  }

  function valorDelRenglon(renglon: Renglon): number {
    const qty = Number(renglon.quantity);
    const costo = Number(renglon.unitCost);
    if (!Number.isFinite(qty) || !Number.isFinite(costo)) return 0;
    return qty * costo;
  }

  const total = renglones.reduce((suma, r) => suma + valorDelRenglon(r), 0);
  const listos = renglones.filter((r) => r.productId && Number(r.quantity) > 0);

  /** Lo que viaja al servidor. Las presentaciones ya vienen convertidas a la unidad base. */
  const payload = listos.map((r) => {
    const producto = productById.get(r.productId)!;
    return {
      productId: r.productId,
      warehouseId: r.warehouseId || undefined,
      presentationLabel:
        r.presentationLabel ||
        `${Number(r.quantity).toLocaleString("es-MX", { maximumFractionDigits: 2 })} ${UNIT_LABELS[producto.baseUnit]}`,
      presentationQty: new Decimal(r.quantity || "0").toString(),
      presentationUnit: producto.baseUnit,
      unitCost: new Decimal(r.unitCost || "0").toString(),
      comment: r.comment,
    };
  });

  return (
    <form action={formAction} className="space-y-6">
      <input type="hidden" name="rows" value={JSON.stringify(payload)} />

      <div className="grid gap-4 rounded-xl border border-neutral-200 bg-white p-4 shadow-sm sm:grid-cols-2 lg:grid-cols-4">
        <div className="space-y-1">
          <label htmlFor="date" className="text-sm font-medium text-neutral-700">
            Fecha
          </label>
          <input
            id="date"
            name="date"
            type="date"
            required
            defaultValue={todayDateInputValue()}
            className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
          />
        </div>

        <div className="space-y-1">
          <label htmlFor="supplierId" className="text-sm font-medium text-neutral-700">
            Proveedor
          </label>
          <select
            id="supplierId"
            name="supplierId"
            className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
          >
            <option value="">Sin proveedor</option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1">
          <label htmlFor="invoiceFolio" className="text-sm font-medium text-neutral-700">
            Folio del papel
          </label>
          <input
            id="invoiceFolio"
            name="invoiceFolio"
            type="text"
            placeholder={folioSugerido}
            className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
          />
          <p className="text-xs text-neutral-400">
            Si lo dejas en blanco se guarda {folioSugerido}.
          </p>
        </div>

        <div className="space-y-1">
          <label htmlFor="evidencia" className="text-sm font-medium text-neutral-700">
            Evidencia (PDF o foto)
          </label>
          <input
            id="evidencia"
            name="evidencia"
            type="file"
            accept={ACEPTA}
            className="w-full rounded-md border border-neutral-200 px-3 py-1.5 text-sm file:mr-3 file:rounded file:border-0 file:bg-neutral-100 file:px-2 file:py-1 file:text-xs"
          />
          <p className="text-xs text-neutral-400">Opcional. Se puede agregar despues.</p>
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white shadow-sm">
        <table className="w-full text-sm">
          <thead className="border-b border-neutral-200 bg-neutral-50 text-left text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-500">
            <tr>
              <th className="px-3 py-3">Producto</th>
              {almacenes.length >= 2 && <th className="px-3 py-3">Almacen</th>}
              <th className="px-3 py-3">Cantidad</th>
              <th className="px-3 py-3 text-right">Precio unitario</th>
              <th className="px-3 py-3 text-right">Valor</th>
              <th className="px-3 py-3">Comentario</th>
              <th className="px-3 py-3" />
            </tr>
          </thead>
          <tbody>
            {renglones.map((renglon) => {
              const producto = productById.get(renglon.productId);
              return (
                <tr key={renglon.key} className="border-t border-neutral-100 align-top">
                  <td className="min-w-[16rem] px-3 py-3">
                    <SearchableSelect
                      name={`producto-${renglon.key}`}
                      options={opcionesDeProducto}
                      value={renglon.productId}
                      onChange={(id) => elegirProducto(renglon.key, id)}
                      placeholder="Teclea el producto..."
                    />
                  </td>
                  {almacenes.length >= 2 && (
                    <td className="px-3 py-3">
                      <SelectorDeAlmacen
                        almacenes={almacenes}
                        valor={renglon.warehouseId}
                        onChange={(id) => cambiar(renglon.key, { warehouseId: id })}
                        name={`almacen-${renglon.key}`}
                        etiqueta={null}
                      />
                    </td>
                  )}
                  <td className="px-3 py-3">
                    {producto ? (
                      <PresentationQuantityInput
                        baseUnit={producto.baseUnit}
                        unitLabel={UNIT_LABELS[producto.baseUnit]}
                        presentations={[
                          ...(producto.presentationUnitQty && producto.presentationUnitLabel
                            ? [
                                {
                                  id: "unidad",
                                  label: producto.presentationUnitLabel,
                                  quantity: producto.presentationUnitQty,
                                  unit: producto.baseUnit,
                                },
                              ]
                            : []),
                          ...producto.presentations,
                        ]}
                        value={renglon.quantity}
                        onChange={(quantity) => cambiar(renglon.key, { quantity })}
                        onPresentationChange={(label) =>
                          cambiar(renglon.key, { presentationLabel: label ?? "" })
                        }
                      />
                    ) : (
                      <span className="text-xs text-neutral-400">Escoge el producto</span>
                    )}
                  </td>
                  <td className="px-3 py-3 text-right">
                    <div className="flex items-center justify-end gap-1">
                      <span className="text-xs text-neutral-400">$</span>
                      <input
                        type="number"
                        step="any"
                        min="0"
                        value={renglon.unitCost}
                        onChange={(e) => cambiar(renglon.key, { unitCost: e.target.value })}
                        placeholder="0.00"
                        className="w-24 rounded-md border border-neutral-200 px-2 py-1 text-right text-sm"
                      />
                      {producto && (
                        <span className="text-xs text-neutral-400">
                          /{UNIT_LABELS[producto.baseUnit]}
                        </span>
                      )}
                    </div>
                    {producto && ultimoCosto[producto.id] === undefined && (
                      <p className="mt-1 text-xs text-amber-600">
                        Nunca se ha comprado: no hay costo del cual partir.
                      </p>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-3 py-3 text-right text-neutral-700">
                    {formatMoney(valorDelRenglon(renglon))}
                  </td>
                  <td className="px-3 py-3">
                    <input
                      type="text"
                      value={renglon.comment}
                      onChange={(e) => cambiar(renglon.key, { comment: e.target.value })}
                      placeholder="Por que la dieron"
                      className="w-full min-w-[10rem] rounded-md border border-neutral-200 px-2 py-1 text-sm"
                    />
                  </td>
                  <td className="px-3 py-3 text-right">
                    {renglones.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          setRenglones((previo) => previo.filter((r) => r.key !== renglon.key))
                        }
                        className="rounded-md px-2 py-1 text-xs font-medium text-neutral-400 transition-colors hover:bg-red-50 hover:text-red-600"
                      >
                        Quitar
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => setRenglones((previo) => [...previo, renglonVacio(almacenInicial)])}
          className="rounded-md border border-neutral-200 bg-white px-3 py-2 text-sm font-medium text-neutral-700 transition-colors hover:bg-neutral-50"
        >
          Agregar producto
        </button>
        <p className="text-sm text-neutral-600">
          Valor de la bonificacion:{" "}
          <strong className="font-semibold text-neutral-900">{formatMoney(total)}</strong>
        </p>
      </div>

      <div className="flex items-center gap-3">
        <BotonDeEnvio trabajando="Registrando..." aviso="No le vuelvas a dar.">
          Registrar bonificacion
        </BotonDeEnvio>
        {listos.length === 0 && (
          <span className="text-sm text-neutral-400">
            Falta escoger un producto y su cantidad.
          </span>
        )}
      </div>

      {/* Se pinta aqui, pegado al boton, y no en el aviso flotante: lo que falla al guardar una
          bonificacion es casi siempre un dato del formulario, y hay que leerlo al lado de el. */}
      {estado?.error && (
        <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {estado.error}
        </p>
      )}
    </form>
  );
}
