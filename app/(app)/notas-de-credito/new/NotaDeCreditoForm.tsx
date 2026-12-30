"use client";

import { useActionState, useMemo, useState } from "react";
import Decimal from "decimal.js";
import { createNotaDeCredito } from "../actions";
import BotonDeEnvio from "@/app/(app)/_components/BotonDeEnvio";
import SearchableSelect, { type ComboOption } from "@/app/(app)/_components/SearchableSelect";
import SelectorDeAlmacen from "@/app/(app)/_components/SelectorDeAlmacen";
import PresentationQuantityInput, {
  type PresentationOption,
} from "@/app/(app)/_components/PresentationQuantityInput";
import type { AlmacenParaCapturar } from "@/lib/almacenes/captura";
import { ACEPTA } from "@/lib/evidencia";
import { todayDateInputValue } from "@/lib/date-inputs";
import { formatMoney } from "@/lib/format";
import { UNIT_LABELS, type UnitValue } from "@/lib/units";

export type ProductoParaAcreditar = {
  id: string;
  name: string;
  baseUnit: UnitValue;
  categoryName: string | null;
  ivaRate: string;
  iepsRate: string;
  presentationUnitLabel: string | null;
  presentationUnitQty: string | null;
  presentations: PresentationOption[];
};

/**
 * Un renglon en pantalla.
 *
 * `quantity` SIEMPRE esta en la unidad base del producto: es lo que devuelve
 * PresentationQuantityInput, y el precio que se teclea es por unidad base. Misma decision que en
 * Bonificaciones y por la misma razon: con dos unidades en juego, cada cuenta de esta pantalla
 * cargaria una conversion encima, y ahi es donde nacen los errores de un centavo que despues
 * nadie encuentra.
 *
 * En un DESCUENTO el monto se teclea directo y la cantidad no se pide: no volvio mercancia.
 */
type Renglon = {
  key: number;
  productId: string;
  warehouseId: string;
  /** En la unidad base del producto. Solo en una devolucion. */
  quantity: string;
  presentationLabel: string;
  /** Por unidad base. Arranca del ultimo costo registrado y se puede corregir. */
  unitCost: string;
  /** Solo en un descuento: lo acreditado, sin IVA, tecleado a mano. */
  montoManual: string;
  ivaRate: string;
  iepsRate: string;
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
  montoManual: "",
  ivaRate: "",
  iepsRate: "",
  comment: "",
});

export default function NotaDeCreditoForm({
  almacenes,
  folioSugerido,
  products,
  suppliers,
  cuentas,
  ultimoCosto,
}: {
  almacenes: AlmacenParaCapturar[];
  folioSugerido: string;
  products: ProductoParaAcreditar[];
  suppliers: { id: string; name: string }[];
  cuentas: { id: string; name: string }[];
  /** productId -> ultimo costo registrado por unidad base, en texto. */
  ultimoCosto: Record<string, string>;
}) {
  const porOmision = almacenes.find((a) => a.esElPorOmision) ?? almacenes[0];
  const almacenInicial = porOmision?.id ?? "";

  const [estado, formAction] = useActionState(createNotaDeCredito, undefined);
  const [tipo, setTipo] = useState<"DEVOLUCION" | "DESCUENTO">("DEVOLUCION");
  const [devuelveDinero, setDevuelveDinero] = useState(false);
  const [renglones, setRenglones] = useState<Renglon[]>([renglonVacio(almacenInicial)]);

  const esDevolucion = tipo === "DEVOLUCION";

  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const opcionesDeProducto: ComboOption[] = useMemo(
    () => products.map((p) => ({ id: p.id, label: p.name, hint: p.categoryName ?? undefined })),
    [products],
  );

  function cambiar(key: number, cambios: Partial<Renglon>) {
    setRenglones((previo) => previo.map((r) => (r.key === key ? { ...r, ...cambios } : r)));
  }

  /** Al elegir producto se prellenan el precio y las tasas del catalogo. */
  function elegirProducto(key: number, productId: string) {
    const producto = productById.get(productId);
    cambiar(key, {
      productId,
      unitCost: ultimoCosto[productId] ?? "",
      ivaRate: producto?.ivaRate ?? "",
      iepsRate: producto?.iepsRate ?? "",
      quantity: "",
      presentationLabel: "",
    });
  }

  /** Lo acreditado por este renglon, SIN IVA. */
  function montoDelRenglon(renglon: Renglon): number {
    if (!esDevolucion) {
      const monto = Number(renglon.montoManual);
      return Number.isFinite(monto) ? monto : 0;
    }
    const qty = Number(renglon.quantity);
    const costo = Number(renglon.unitCost);
    if (!Number.isFinite(qty) || !Number.isFinite(costo)) return 0;
    return qty * costo;
  }

  /** Lo que de verdad baja la deuda: con impuesto, porque la deuda lo lleva. */
  function creditoDelRenglon(renglon: Renglon): number {
    const base = montoDelRenglon(renglon);
    const iva = Number(renglon.ivaRate) || 0;
    const ieps = Number(renglon.iepsRate) || 0;
    const conIeps = base * (1 + ieps / 100);
    return conIeps * (1 + iva / 100);
  }

  const subtotal = renglones.reduce((suma, r) => suma + montoDelRenglon(r), 0);
  const credito = renglones.reduce((suma, r) => suma + creditoDelRenglon(r), 0);

  const listos = renglones.filter((r) =>
    esDevolucion ? r.productId && Number(r.quantity) > 0 : montoDelRenglon(r) > 0,
  );

  /** Lo que viaja al servidor. Las presentaciones ya vienen convertidas a la unidad base. */
  const payload = listos.map((r) => {
    const producto = productById.get(r.productId);
    return {
      productId: r.productId || undefined,
      warehouseId: esDevolucion ? r.warehouseId || undefined : undefined,
      presentationLabel:
        esDevolucion && producto
          ? r.presentationLabel ||
            `${Number(r.quantity).toLocaleString("es-MX", { maximumFractionDigits: 2 })} ${UNIT_LABELS[producto.baseUnit]}`
          : undefined,
      presentationQty:
        esDevolucion && producto ? new Decimal(r.quantity || "0").toString() : undefined,
      presentationUnit: esDevolucion && producto ? producto.baseUnit : undefined,
      amount: new Decimal(montoDelRenglon(r).toFixed(6)).toString(),
      unitCost: new Decimal(r.unitCost || "0").toString(),
      ivaRate: r.ivaRate,
      iepsRate: r.iepsRate,
      comment: r.comment,
    };
  });

  return (
    <form action={formAction} className="space-y-6">
      <input type="hidden" name="rows" value={JSON.stringify(payload)} />
      <input type="hidden" name="tipo" value={tipo} />

      {/* La clase va arriba y sola porque cambia lo que la nota HACE, no solo lo que dice:
          una devolucion saca mercancia del inventario y un descuento no. */}
      <fieldset className="rounded-xl border border-neutral-200 bg-white p-4 shadow-sm">
        <legend className="px-1 text-sm font-medium text-neutral-700">Que clase de nota es</legend>
        <div className="mt-2 grid gap-3 sm:grid-cols-2">
          {(
            [
              {
                valor: "DEVOLUCION" as const,
                titulo: "Devolucion de mercancia",
                texto:
                  "Le regresaste producto. Sale del inventario y baja lo que le debes.",
              },
              {
                valor: "DESCUENTO" as const,
                titulo: "Descuento sobre la factura",
                texto:
                  "No volvio nada: te facturo de mas. El inventario no se toca, solo baja la deuda.",
              },
            ] as const
          ).map((opcion) => (
            <label
              key={opcion.valor}
              className={`flex cursor-pointer gap-3 rounded-lg border p-3 text-sm transition-colors ${
                tipo === opcion.valor
                  ? "border-neutral-900 bg-neutral-50"
                  : "border-neutral-200 hover:bg-neutral-50"
              }`}
            >
              <input
                type="radio"
                name="tipoVisible"
                className="mt-0.5"
                checked={tipo === opcion.valor}
                onChange={() => setTipo(opcion.valor)}
              />
              <span>
                <span className="block font-medium text-neutral-900">{opcion.titulo}</span>
                <span className="block text-xs text-neutral-500">{opcion.texto}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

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
            required
            defaultValue=""
            className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
          >
            <option value="" disabled>
              Escoge...
            </option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <p className="text-xs text-neutral-400">
            Obligatorio: sin proveedor no hay deuda que bajar.
          </p>
        </div>

        <div className="space-y-1">
          <label htmlFor="purchaseFolio" className="text-sm font-medium text-neutral-700">
            Compra que acredita
          </label>
          <input
            id="purchaseFolio"
            name="purchaseFolio"
            type="text"
            inputMode="numeric"
            placeholder="87"
            className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
          />
          <p className="text-xs text-neutral-400">
            Opcional. Si lo pones, ese folio queda debiendo menos en Pagos; si no, queda como
            saldo a favor del proveedor.
          </p>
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

        <div className="space-y-1 sm:col-span-2">
          <label htmlFor="comment" className="text-sm font-medium text-neutral-700">
            Comentario
          </label>
          <input
            id="comment"
            name="comment"
            type="text"
            placeholder="Por que la expidio"
            className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
          />
        </div>

        <div className="space-y-1 sm:col-span-2">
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
        </div>
      </div>

      {/* El dinero. Por omision la nota NO mueve caja: baja lo que le debes. Solo si el
          proveedor de verdad te regreso el dinero entra a una cuenta. */}
      <div className="rounded-xl border border-neutral-200 bg-white p-4 shadow-sm">
        <label className="flex cursor-pointer items-start gap-3 text-sm">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={devuelveDinero}
            onChange={(e) => setDevuelveDinero(e.target.checked)}
          />
          <span>
            <span className="block font-medium text-neutral-900">
              El proveedor me regreso el dinero
            </span>
            <span className="block text-xs text-neutral-500">
              Dejalo apagado si la nota se va a quedar a cuenta: asi nada mas baja lo que le
              debes y no se mueve un peso de la caja, que es lo normal.
            </span>
          </span>
        </label>
        {devuelveDinero && (
          <div className="mt-3 max-w-sm space-y-1">
            <label htmlFor="accountId" className="text-sm font-medium text-neutral-700">
              A que cuenta entro
            </label>
            <select
              id="accountId"
              name="accountId"
              required
              defaultValue=""
              className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
            >
              <option value="" disabled>
                Escoge...
              </option>
              {cuentas.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <p className="text-xs text-neutral-400">
              Entra {formatMoney(credito)} como ingreso, con impuesto incluido.
            </p>
          </div>
        )}
      </div>

      <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white shadow-sm">
        <table className="w-full text-sm">
          <thead className="border-b border-neutral-200 bg-neutral-50 text-left text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-500">
            <tr>
              <th className="px-3 py-3">Producto</th>
              {esDevolucion && almacenes.length >= 2 && <th className="px-3 py-3">Almacen</th>}
              {esDevolucion && <th className="px-3 py-3">Cantidad</th>}
              {esDevolucion && <th className="px-3 py-3 text-right">Precio unitario</th>}
              <th className="px-3 py-3 text-right">{esDevolucion ? "Monto" : "Monto sin IVA"}</th>
              <th className="px-3 py-3 text-right">IVA %</th>
              <th className="px-3 py-3 text-right">IEPS %</th>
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
                      placeholder={
                        esDevolucion ? "Teclea el producto..." : "Opcional en un descuento"
                      }
                    />
                  </td>
                  {esDevolucion && almacenes.length >= 2 && (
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
                  {esDevolucion && (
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
                  )}
                  {esDevolucion && (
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
                    </td>
                  )}
                  <td className="whitespace-nowrap px-3 py-3 text-right text-neutral-700">
                    {esDevolucion ? (
                      formatMoney(montoDelRenglon(renglon))
                    ) : (
                      <div className="flex items-center justify-end gap-1">
                        <span className="text-xs text-neutral-400">$</span>
                        <input
                          type="number"
                          step="any"
                          min="0"
                          value={renglon.montoManual}
                          onChange={(e) => cambiar(renglon.key, { montoManual: e.target.value })}
                          placeholder="0.00"
                          className="w-28 rounded-md border border-neutral-200 px-2 py-1 text-right text-sm"
                        />
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-3 text-right">
                    <input
                      type="number"
                      step="any"
                      min="0"
                      max="100"
                      value={renglon.ivaRate}
                      onChange={(e) => cambiar(renglon.key, { ivaRate: e.target.value })}
                      placeholder="0"
                      className="w-16 rounded-md border border-neutral-200 px-2 py-1 text-right text-sm"
                    />
                  </td>
                  <td className="px-3 py-3 text-right">
                    <input
                      type="number"
                      step="any"
                      min="0"
                      max="100"
                      value={renglon.iepsRate}
                      onChange={(e) => cambiar(renglon.key, { iepsRate: e.target.value })}
                      placeholder="0"
                      className="w-16 rounded-md border border-neutral-200 px-2 py-1 text-right text-sm"
                    />
                  </td>
                  <td className="px-3 py-3">
                    <input
                      type="text"
                      value={renglon.comment}
                      onChange={(e) => cambiar(renglon.key, { comment: e.target.value })}
                      placeholder="Detalle"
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
          Agregar renglon
        </button>
        <p className="text-sm text-neutral-600">
          Sin IVA: <strong className="font-medium text-neutral-900">{formatMoney(subtotal)}</strong>
          {" · "}
          Le baja a lo que le debes:{" "}
          <strong className="font-semibold text-neutral-900">{formatMoney(credito)}</strong>
        </p>
      </div>

      <div className="flex items-center gap-3">
        <BotonDeEnvio trabajando="Registrando..." aviso="No le vuelvas a dar.">
          Registrar nota de credito
        </BotonDeEnvio>
        {listos.length === 0 && (
          <span className="text-sm text-neutral-400">
            {esDevolucion
              ? "Falta escoger un producto y su cantidad."
              : "Falta capturar el monto del descuento."}
          </span>
        )}
      </div>

      {/* Se pinta aqui, pegado al boton, y no en el aviso flotante: lo que falla al guardar una
          nota de credito es casi siempre un dato del formulario, y hay que leerlo al lado de el. */}
      {estado?.error && (
        <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {estado.error}
        </p>
      )}
    </form>
  );
}
