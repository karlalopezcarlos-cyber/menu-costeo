"use client";

import { useState } from "react";
import { updatePurchaseOrderItems } from "./actions";
import PresentationQuantityInput, {
  type PresentationOption,
} from "../../_components/PresentationQuantityInput";
import type { UnitValue } from "@/lib/units";
import { formatMoney } from "@/lib/format";

export type OrderItemRow = {
  id: string;
  productName: string;
  baseUnit: UnitValue;
  unitLabel: string;
  presentationLabel: string;
  quantity: number;
  comment: string;
  unitPrice: string;
  supplierCode: string;
  presentations: PresentationOption[];
};

export type OrderHeaderFields = {
  expectedDate: string;
  shippingMethod: string;
  paymentTerms: string;
  deliverToName: string;
  deliveryWindow: string;
};

type SupplierOption = { id: string; name: string };

export default function OrderItemsForm({
  orderId,
  rows,
  suppliers,
  initialSupplierId,
  initialComment,
  initialHeader,
}: {
  orderId: string;
  rows: OrderItemRow[];
  suppliers: SupplierOption[];
  initialSupplierId: string;
  initialComment: string;
  initialHeader: OrderHeaderFields;
}) {
  const [presentations, setPresentations] = useState<Record<string, string>>(() =>
    Object.fromEntries(rows.map((r) => [r.id, r.presentationLabel])),
  );
  const [quantities, setQuantities] = useState<Record<string, string>>(() =>
    Object.fromEntries(rows.map((r) => [r.id, String(r.quantity)])),
  );
  const [comments, setComments] = useState<Record<string, string>>(() =>
    Object.fromEntries(rows.map((r) => [r.id, r.comment])),
  );
  const [prices, setPrices] = useState<Record<string, string>>(() =>
    Object.fromEntries(rows.map((r) => [r.id, r.unitPrice])),
  );
  const [codes, setCodes] = useState<Record<string, string>>(() =>
    Object.fromEntries(rows.map((r) => [r.id, r.supplierCode])),
  );
  const [removed, setRemoved] = useState<Record<string, boolean>>({});
  const [supplierId, setSupplierId] = useState(initialSupplierId);

  const boundSave = updatePurchaseOrderItems.bind(null, orderId);

  const total = rows.reduce((suma, row) => {
    if (removed[row.id]) return suma;
    const cantidad = Number(quantities[row.id] ?? row.quantity);
    const precio = Number(prices[row.id] ?? row.unitPrice);
    if (!Number.isFinite(cantidad) || !Number.isFinite(precio) || !(prices[row.id] ?? row.unitPrice)) {
      return suma;
    }
    return suma + cantidad * precio;
  }, 0);

  return (
    <form action={boundSave} className="space-y-3">
      <div className="grid grid-cols-2 gap-3 rounded-xl border border-neutral-200 bg-white shadow-sm p-5">
        <div className="space-y-1">
          <label htmlFor="supplierId" className="text-sm font-medium text-neutral-700">
            Proveedor (opcional)
          </label>
          <select
            id="supplierId"
            name="supplierId"
            value={supplierId}
            onChange={(e) => setSupplierId(e.target.value)}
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
          <label htmlFor="comment" className="text-sm font-medium text-neutral-700">
            Notas y comentarios (opcional)
          </label>
          <textarea
            id="comment"
            name="comment"
            rows={1}
            defaultValue={initialComment}
            placeholder="Ej. entregar antes de las 10 am"
            className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
          />
        </div>
      </div>

      <div className="grid gap-4 rounded-xl border border-neutral-200 bg-white p-5 shadow-sm sm:grid-cols-3">
        <p className="text-sm font-medium text-neutral-800 sm:col-span-3">
          Lo que va impreso en la orden de compra
        </p>
        <Campo nombre="expectedDate" etiqueta="Entrega para" tipo="date" valor={initialHeader.expectedDate} />
        <Campo
          nombre="shippingMethod"
          etiqueta="Forma de entrega"
          valor={initialHeader.shippingMethod}
          ejemplo="Entregar en domicilio"
        />
        <Campo nombre="paymentTerms" etiqueta="Forma de pago" valor={initialHeader.paymentTerms} ejemplo="Credito" />
        <Campo
          nombre="deliverToName"
          etiqueta="Entregar a"
          valor={initialHeader.deliverToName}
          ejemplo="Nombre de quien recibe"
        />
        <Campo
          nombre="deliveryWindow"
          etiqueta="Horario"
          valor={initialHeader.deliveryWindow}
          ejemplo="Entrega en horario de 1 a 2 pm"
        />
        <p className="text-xs text-neutral-500 sm:col-span-3">
          Lo que dejes en blanco no se imprime. El domicilio, la razon social y el RFC salen de
          Configuracion &gt; Datos fiscales.
        </p>
      </div>

      <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-sm">
        <table className="w-full text-sm">
          <thead className="border-b border-neutral-200 bg-neutral-50 text-left text-neutral-500">
            <tr>
              <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">Producto</th>
              <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">Cantidad</th>
              <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">Codigo</th>
              <th className="px-4 py-3 text-right text-[11px] font-semibold uppercase tracking-[0.08em]">
                P. unitario
              </th>
              <th className="px-4 py-3 text-right text-[11px] font-semibold uppercase tracking-[0.08em]">
                Importe
              </th>
              <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">Comentario</th>
              <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]"></th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-6 text-center text-neutral-400">
                  Este pedido no tiene productos.
                </td>
              </tr>
            )}
            {rows.map((row) => {
              const isRemoved = !!removed[row.id];
              const cantidad = Number(quantities[row.id] ?? row.quantity);
              const precioTexto = prices[row.id] ?? row.unitPrice;
              const precio = Number(precioTexto);
              const importe =
                !isRemoved && precioTexto && Number.isFinite(cantidad) && Number.isFinite(precio)
                  ? cantidad * precio
                  : null;
              return (
                <tr key={row.id} className={`border-t border-neutral-100 ${isRemoved ? "opacity-40" : ""}`}>
                  <td className="px-4 py-3">{row.productName}</td>
                  <td className="px-4 py-3">
                    <input
                      type="hidden"
                      name={`presentation:${row.id}`}
                      value={presentations[row.id] ?? row.presentationLabel}
                    />
                    <input
                      type="hidden"
                      name={`qty:${row.id}`}
                      value={isRemoved ? "0" : (quantities[row.id] ?? String(row.quantity))}
                    />
                    <PresentationQuantityInput
                      baseUnit={row.baseUnit}
                      unitLabel={row.unitLabel}
                      presentations={row.presentations}
                      value={quantities[row.id] ?? String(row.quantity)}
                      onChange={(qty) => setQuantities((prev) => ({ ...prev, [row.id]: qty }))}
                      onPresentationChange={(label) => {
                        if (label) setPresentations((prev) => ({ ...prev, [row.id]: label }));
                      }}
                      disabled={isRemoved}
                      multiPresentation
                      initialPresentationLabel={row.presentationLabel}
                    />
                  </td>
                  <td className="px-4 py-3">
                    <input
                      name={`supplierCode:${row.id}`}
                      value={codes[row.id] ?? row.supplierCode}
                      onChange={(e) => setCodes((prev) => ({ ...prev, [row.id]: e.target.value }))}
                      disabled={isRemoved}
                      placeholder="5008"
                      className="w-20 rounded-md border border-neutral-200 px-2 py-1 text-sm tabular-nums"
                    />
                  </td>
                  <td className="px-4 py-3 text-right">
                    <input
                      name={`unitPrice:${row.id}`}
                      type="number"
                      step="0.01"
                      min="0"
                      value={precioTexto}
                      onChange={(e) => setPrices((prev) => ({ ...prev, [row.id]: e.target.value }))}
                      disabled={isRemoved}
                      placeholder="—"
                      className="w-24 rounded-md border border-neutral-200 px-2 py-1 text-right text-sm tabular-nums"
                    />
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums text-neutral-700">
                    {importe === null ? "—" : formatMoney(importe)}
                  </td>
                  <td className="px-4 py-3">
                    <input
                      name={`itemComment:${row.id}`}
                      value={comments[row.id] ?? row.comment}
                      onChange={(e) =>
                        setComments((prev) => ({ ...prev, [row.id]: e.target.value }))
                      }
                      disabled={isRemoved}
                      placeholder="Opcional"
                      className="w-full rounded-md border border-neutral-200 px-2 py-1 text-sm"
                    />
                  </td>
                  <td className="px-4 py-3">
                    {isRemoved ? (
                      <button
                        type="button"
                        onClick={() => setRemoved((prev) => ({ ...prev, [row.id]: false }))}
                        className="text-sm text-neutral-500 hover:underline"
                      >
                        Deshacer
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setRemoved((prev) => ({ ...prev, [row.id]: true }))}
                        className="text-neutral-400 hover:text-red-600"
                        title="Quitar del pedido"
                      >
                        ✕
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
          {total > 0 && (
            <tfoot className="border-t border-neutral-200 bg-neutral-50">
              <tr>
                <td colSpan={4} className="px-4 py-3 text-right text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-500">
                  Total estimado
                </td>
                <td className="px-4 py-3 text-right font-semibold tabular-nums text-neutral-900">
                  {formatMoney(total)}
                </td>
                <td colSpan={2} />
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      {rows.length > 0 && (
        <button
          type="submit"
          className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-neutral-800"
        >
          Guardar cambios
        </button>
      )}
    </form>
  );
}

function Campo({
  nombre,
  etiqueta,
  valor,
  ejemplo,
  tipo = "text",
}: {
  nombre: string;
  etiqueta: string;
  valor: string;
  ejemplo?: string;
  tipo?: string;
}) {
  return (
    <label className="space-y-1">
      <span className="text-sm font-medium text-neutral-700">{etiqueta}</span>
      <input
        name={nombre}
        type={tipo}
        defaultValue={valor}
        placeholder={ejemplo}
        className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
      />
    </label>
  );
}
