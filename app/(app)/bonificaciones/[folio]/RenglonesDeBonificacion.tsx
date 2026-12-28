"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  addBonificacionItem,
  deleteBonificacionItem,
  updateBonificacionItem,
} from "./actions";
import SearchableSelect, { type ComboOption } from "@/app/(app)/_components/SearchableSelect";
import SelectorDeAlmacen from "@/app/(app)/_components/SelectorDeAlmacen";
import type { AlmacenParaCapturar } from "@/lib/almacenes/captura";
import { formatBonificacionFolio } from "@/lib/bonificaciones/folio";
import { formatMoney } from "@/lib/format";
import { UNIT_LABELS, type UnitValue } from "@/lib/units";

export type RenglonGuardado = {
  id: string;
  productName: string;
  baseUnit: UnitValue;
  unitLabel: string;
  warehouseId: string;
  warehouseName: string;
  presentationLabel: string;
  /** En la unidad base del producto. */
  presentationQty: string;
  /** Por unidad base. */
  unitCost: string;
  total: number;
  comment: string;
};

export type ProductoParaAgregar = {
  id: string;
  name: string;
  baseUnit: UnitValue;
  categoryName: string | null;
};

/**
 * Los productos de una bonificacion ya registrada: editarlos, quitarlos y agregar otros.
 *
 * El producto de un renglon NO se cambia, a proposito: cambiarlo seria sacar mercancia de un
 * articulo y meterla a otro en un solo movimiento, y en el kardex se veria como si el primero
 * nunca hubiera entrado. Si el producto estaba mal, se quita el renglon y se agrega el correcto;
 * asi quedan los dos movimientos en la bitacora y el kardex cuenta la historia completa.
 */
export default function RenglonesDeBonificacion({
  folio,
  renglones,
  almacenes,
  products,
  ultimoCosto,
}: {
  folio: number;
  renglones: RenglonGuardado[];
  almacenes: AlmacenParaCapturar[];
  products: ProductoParaAgregar[];
  ultimoCosto: Record<string, string>;
}) {
  const router = useRouter();
  const [trabajando, startTrabajo] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [editando, setEditando] = useState<string | null>(null);
  const [agregando, setAgregando] = useState(false);

  const porOmision = almacenes.find((a) => a.esElPorOmision) ?? almacenes[0];

  const opciones: ComboOption[] = useMemo(
    () => products.map((p) => ({ id: p.id, label: p.name, hint: p.categoryName ?? undefined })),
    [products],
  );

  // El renglon nuevo
  const [nuevoProductId, setNuevoProductId] = useState("");
  const [nuevoAlmacen, setNuevoAlmacen] = useState(porOmision?.id ?? "");
  const [nuevaCantidad, setNuevaCantidad] = useState("");
  const [nuevoCosto, setNuevoCosto] = useState("");
  const [nuevoComentario, setNuevoComentario] = useState("");
  const productoNuevo = products.find((p) => p.id === nuevoProductId);

  function correr(fn: () => Promise<{ error?: string } | void>, alTerminar?: () => void) {
    setError(null);
    startTrabajo(async () => {
      const resultado = await fn();
      if (resultado && "error" in resultado && resultado.error) setError(resultado.error);
      else {
        alTerminar?.();
        router.refresh();
      }
    });
  }

  function guardarRenglon(id: string, formData: FormData) {
    correr(() => updateBonificacionItem(id, formData), () => setEditando(null));
  }

  function quitar(renglon: RenglonGuardado) {
    const aviso =
      `Quitar ${renglon.productName} de esta bonificacion?\n\n` +
      `${renglon.presentationLabel} (${formatMoney(renglon.total)}) van a dejar de sumar al ` +
      `inventario.\n\nQueda anotado en la bitacora.`;
    if (!window.confirm(aviso)) return;
    correr(() => deleteBonificacionItem(renglon.id));
  }

  function agregar() {
    if (!productoNuevo) return;
    const formData = new FormData();
    formData.set("productId", nuevoProductId);
    formData.set("warehouseId", nuevoAlmacen);
    formData.set("presentationQty", nuevaCantidad);
    formData.set("presentationUnit", productoNuevo.baseUnit);
    formData.set("unitCost", nuevoCosto || "0");
    formData.set("comment", nuevoComentario);
    correr(
      () => addBonificacionItem(folio, formData),
      () => {
        setAgregando(false);
        setNuevoProductId("");
        setNuevaCantidad("");
        setNuevoCosto("");
        setNuevoComentario("");
      },
    );
  }

  const valorNuevo = (Number(nuevaCantidad) || 0) * (Number(nuevoCosto) || 0);

  return (
    <section className="space-y-3">
      <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white shadow-sm">
        <table className="w-full text-sm">
          <thead className="border-b border-neutral-200 bg-neutral-50 text-left text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-500">
            <tr>
              <th className="px-3 py-3">Producto</th>
              {almacenes.length >= 2 && <th className="px-3 py-3">Almacen</th>}
              <th className="px-3 py-3 text-right">Cantidad</th>
              <th className="px-3 py-3 text-right">Precio unitario</th>
              <th className="px-3 py-3 text-right">Valor</th>
              <th className="px-3 py-3">Comentario</th>
              <th className="px-3 py-3" />
            </tr>
          </thead>
          <tbody>
            {renglones.map((renglon) =>
              editando === renglon.id ? (
                <tr key={renglon.id} className="border-t border-neutral-100 bg-amber-50/40">
                  <td colSpan={almacenes.length >= 2 ? 7 : 6} className="px-3 py-3">
                    <form action={(fd) => guardarRenglon(renglon.id, fd)} className="space-y-3">
                      <p className="text-sm font-medium text-neutral-700">
                        {renglon.productName}
                        <span className="ml-2 text-xs font-normal text-neutral-400">
                          El producto no se cambia: quita el renglon y agrega el correcto.
                        </span>
                      </p>
                      <div className="flex flex-wrap items-end gap-3">
                        {almacenes.length >= 2 && (
                          <SelectorDeAlmacen
                            almacenes={almacenes}
                            name="warehouseId"
                            valor={renglon.warehouseId || porOmision?.id}
                          />
                        )}
                        <div className="space-y-1">
                          <label className="block text-xs font-medium text-neutral-600">
                            Cantidad ({renglon.unitLabel})
                          </label>
                          <input
                            name="presentationQty"
                            type="number"
                            step="any"
                            min="0"
                            required
                            defaultValue={renglon.presentationQty}
                            className="w-28 rounded-md border border-neutral-200 px-2 py-2 text-sm"
                          />
                        </div>
                        <input
                          type="hidden"
                          name="presentationUnit"
                          value={renglon.baseUnit}
                        />
                        <div className="space-y-1">
                          <label className="block text-xs font-medium text-neutral-600">
                            Precio por {renglon.unitLabel}
                          </label>
                          <input
                            name="unitCost"
                            type="number"
                            step="any"
                            min="0"
                            defaultValue={renglon.unitCost}
                            className="w-28 rounded-md border border-neutral-200 px-2 py-2 text-sm"
                          />
                        </div>
                        <div className="flex-1 space-y-1">
                          <label className="block text-xs font-medium text-neutral-600">
                            Comentario
                          </label>
                          <input
                            name="comment"
                            type="text"
                            defaultValue={renglon.comment}
                            className="w-full min-w-[10rem] rounded-md border border-neutral-200 px-2 py-2 text-sm"
                          />
                        </div>
                        <button
                          type="submit"
                          disabled={trabajando}
                          className="rounded-md bg-neutral-900 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-neutral-800 disabled:opacity-60"
                        >
                          {trabajando ? "Guardando..." : "Guardar"}
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditando(null)}
                          className="rounded-md px-3 py-2 text-sm text-neutral-500 transition-colors hover:bg-neutral-100"
                        >
                          Cancelar
                        </button>
                      </div>
                    </form>
                  </td>
                </tr>
              ) : (
                <tr
                  key={renglon.id}
                  className="border-t border-neutral-100 transition-colors hover:bg-neutral-50"
                >
                  <td className="px-3 py-3 text-neutral-700">{renglon.productName}</td>
                  {almacenes.length >= 2 && (
                    <td className="px-3 py-3 text-neutral-500">
                      {renglon.warehouseName || "Sin almacen"}
                    </td>
                  )}
                  <td className="whitespace-nowrap px-3 py-3 text-right text-neutral-600">
                    {renglon.presentationLabel}
                  </td>
                  <td className="whitespace-nowrap px-3 py-3 text-right text-neutral-500">
                    {Number(renglon.unitCost) === 0 ? (
                      <span className="text-neutral-400">sin valor</span>
                    ) : (
                      `${formatMoney(Number(renglon.unitCost))} / ${renglon.unitLabel}`
                    )}
                  </td>
                  <td className="whitespace-nowrap px-3 py-3 text-right">
                    {formatMoney(renglon.total)}
                  </td>
                  <td className="max-w-[12rem] truncate px-3 py-3 text-neutral-500" title={renglon.comment}>
                    {renglon.comment}
                  </td>
                  <td className="whitespace-nowrap px-3 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => setEditando(renglon.id)}
                      disabled={trabajando}
                      className="rounded-md px-2 py-1 text-xs font-medium text-neutral-500 transition-colors hover:bg-neutral-100 disabled:opacity-40"
                    >
                      Editar
                    </button>
                    <button
                      type="button"
                      onClick={() => quitar(renglon)}
                      disabled={trabajando}
                      className="rounded-md px-2 py-1 text-xs font-medium text-neutral-400 transition-colors hover:bg-red-50 hover:text-red-600 disabled:opacity-40"
                    >
                      Quitar
                    </button>
                  </td>
                </tr>
              ),
            )}
          </tbody>
        </table>
      </div>

      {error && (
        <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}

      {agregando ? (
        <div className="space-y-3 rounded-xl border border-neutral-200 bg-white p-4 shadow-sm">
          <p className="text-sm font-medium text-neutral-700">Agregar un producto a {formatBonificacionFolio(folio)}</p>
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-[16rem] flex-1 space-y-1">
              <label className="block text-xs font-medium text-neutral-600">Producto</label>
              <SearchableSelect
                name="productoNuevo"
                options={opciones}
                value={nuevoProductId}
                onChange={(id) => {
                  setNuevoProductId(id);
                  setNuevoCosto(ultimoCosto[id] ?? "");
                }}
                placeholder="Teclea el producto..."
              />
            </div>
            {almacenes.length >= 2 && (
              <SelectorDeAlmacen
                almacenes={almacenes}
                valor={nuevoAlmacen}
                onChange={setNuevoAlmacen}
                name="almacenNuevo"
                etiqueta="Almacen"
              />
            )}
            <div className="space-y-1">
              <label className="block text-xs font-medium text-neutral-600">
                Cantidad {productoNuevo ? `(${UNIT_LABELS[productoNuevo.baseUnit]})` : ""}
              </label>
              <input
                type="number"
                step="any"
                min="0"
                value={nuevaCantidad}
                onChange={(e) => setNuevaCantidad(e.target.value)}
                className="w-28 rounded-md border border-neutral-200 px-2 py-2 text-sm"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-xs font-medium text-neutral-600">
                Precio {productoNuevo ? `por ${UNIT_LABELS[productoNuevo.baseUnit]}` : ""}
              </label>
              <input
                type="number"
                step="any"
                min="0"
                value={nuevoCosto}
                onChange={(e) => setNuevoCosto(e.target.value)}
                placeholder="0.00"
                className="w-28 rounded-md border border-neutral-200 px-2 py-2 text-sm"
              />
            </div>
            <div className="flex-1 space-y-1">
              <label className="block text-xs font-medium text-neutral-600">Comentario</label>
              <input
                type="text"
                value={nuevoComentario}
                onChange={(e) => setNuevoComentario(e.target.value)}
                className="w-full min-w-[10rem] rounded-md border border-neutral-200 px-2 py-2 text-sm"
              />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={agregar}
              disabled={trabajando || !productoNuevo || !(Number(nuevaCantidad) > 0)}
              className="rounded-md bg-neutral-900 px-3.5 py-2 text-sm font-medium text-white transition-colors hover:bg-neutral-800 disabled:opacity-40"
            >
              {trabajando ? "Agregando..." : "Agregar"}
            </button>
            <button
              type="button"
              onClick={() => setAgregando(false)}
              className="rounded-md px-3 py-2 text-sm text-neutral-500 transition-colors hover:bg-neutral-100"
            >
              Cancelar
            </button>
            <span className="text-sm text-neutral-500">
              Valor: <strong className="font-medium text-neutral-700">{formatMoney(valorNuevo)}</strong>
            </span>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setAgregando(true)}
          className="rounded-md border border-neutral-200 bg-white px-3 py-2 text-sm font-medium text-neutral-700 transition-colors hover:bg-neutral-50"
        >
          Agregar producto
        </button>
      )}
    </section>
  );
}
