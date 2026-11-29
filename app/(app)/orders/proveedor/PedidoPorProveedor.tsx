"use client";

import { useActionState, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Decimal from "decimal.js";
import { convertQty, UNIT_LABELS, type UnitValue } from "@/lib/units";
import SearchableSelect from "../../_components/SearchableSelect";
import { formatMoney } from "@/lib/format";
import {
  crearPedidoDeProveedor,
  quitarDeListaDeProveedor,
  type PedidoProveedorState,
} from "./actions";

export type OpcionPresentacion = { id: string; label: string; quantity: string; unit: UnitValue };

export type ProductoDelCatalogo = {
  id: string;
  nombre: string;
  baseUnit: UnitValue;
  presentaciones: OpcionPresentacion[];
};

export type SugerenciaSerializada = {
  productId: string;
  nombre: string;
  baseUnit: UnitValue;
  presentaciones: OpcionPresentacion[];
  cantidadSugerida: string;
  presentacionSugerida: string | null;
  codigoProveedor: string | null;
  precioSugerido: string | null;
  enLista: boolean;
  vecesPedido: number;
  ultimaVez: string | null;
};

type Renglon = {
  productId: string;
  nombre: string;
  baseUnit: UnitValue;
  presentaciones: OpcionPresentacion[];
  /** "base" o el id de una presentacion. */
  presentacionId: string;
  /** Cuantas piezas de esa presentacion (o cuantas unidades base). */
  conteo: string;
  precio: string;
  /** Lo que cobro la ultima vez, para poder ver si hoy viene mas caro. */
  precioAnterior: string | null;
  codigo: string;
  nota: string;
  marcado: boolean;
  enLista: boolean;
  vecesPedido: number;
  ultimaVez: string | null;
};

const BASE = "base";
const vacio: PedidoProveedorState = {};

/** Cuanto es el renglon en unidad base, que es como se guarda el pedido. */
function cantidadBase(r: Renglon): Decimal | null {
  const n = Number(r.conteo);
  if (!r.conteo || !Number.isFinite(n) || n <= 0) return null;
  if (r.presentacionId === BASE) return new Decimal(n);
  const presentacion = r.presentaciones.find((p) => p.id === r.presentacionId);
  if (!presentacion) return null;
  try {
    return convertQty(new Decimal(n).times(presentacion.quantity), presentacion.unit, r.baseUnit);
  } catch {
    return null;
  }
}

/**
 * Cuanto se movio el precio contra la ultima compra.
 *
 * No bloquea nada: el proveedor sube precios y eso es legitimo. Lo que no es legitimo es
 * enterarse hasta que llega la factura, y para eso basta verlo aqui mientras se arma el pedido.
 * Debajo del 1% no se dice nada: eso es redondeo, no un aumento.
 */
function cambioDePrecio(r: Renglon): { pct: string; sube: boolean } | null {
  if (!r.precioAnterior || !r.precio) return null;
  const antes = Number(r.precioAnterior);
  const ahora = Number(r.precio);
  if (!Number.isFinite(antes) || !Number.isFinite(ahora) || antes <= 0) return null;
  const delta = ((ahora - antes) / antes) * 100;
  if (Math.abs(delta) < 1) return null;
  return { pct: Math.abs(delta).toFixed(0), sube: delta > 0 };
}

function etiqueta(r: Renglon): string {
  const presentacion = r.presentaciones.find((p) => p.id === r.presentacionId);
  return presentacion
    ? `${r.conteo} ${presentacion.label}`
    : `${r.conteo} ${UNIT_LABELS[r.baseUnit] ?? r.baseUnit}`;
}

/**
 * Al abrir, la presentacion que se propone es la de la ultima vez: si antes se pidio por
 * costal, hoy tambien se pide por costal. Se busca por su etiqueta, que es lo unico que quedo
 * guardado de aquella captura.
 */
function presentacionDeLaUltimaVez(s: SugerenciaSerializada): { id: string; conteo: string } {
  const base = { id: BASE, conteo: s.cantidadSugerida };
  if (!s.presentacionSugerida) return base;
  const match = s.presentacionSugerida.match(/^(\d+(?:\.\d+)?)\s+(.+)$/);
  if (!match) return base;
  const presentacion = s.presentaciones.find((p) => p.label === match[2]);
  return presentacion ? { id: presentacion.id, conteo: match[1] } : base;
}

export default function PedidoPorProveedor({
  proveedores,
  supplierId,
  nombreProveedor,
  sugerencias,
  origen,
  catalogo,
  manana,
  valoresPorOmision,
}: {
  proveedores: { id: string; nombre: string }[];
  supplierId: string | null;
  nombreProveedor: string | null;
  sugerencias: SugerenciaSerializada[];
  origen: "lista" | "historial" | "vacio";
  catalogo: ProductoDelCatalogo[];
  /** La fecha de entrega que se propone: el dia siguiente, que es lo normal en un pedido. */
  manana: string;
  valoresPorOmision: { entregarA: string; horario: string; embarque: string; formaDePago: string };
}) {
  const router = useRouter();
  const [state, formAction, pending] = useActionState(crearPedidoDeProveedor, vacio);
  const [quitando, startQuitar] = useTransition();
  const [busqueda, setBusqueda] = useState("");

  const [renglones, setRenglones] = useState<Renglon[]>(() =>
    sugerencias.map((s) => {
      const presentacion = presentacionDeLaUltimaVez(s);
      return {
        productId: s.productId,
        nombre: s.nombre,
        baseUnit: s.baseUnit,
        presentaciones: s.presentaciones,
        presentacionId: presentacion.id,
        conteo: presentacion.conteo,
        precio: s.precioSugerido ?? "",
        precioAnterior: s.precioSugerido,
        codigo: s.codigoProveedor ?? "",
        nota: "",
        // Arrancan marcados: lo normal es volver a pedir la lista completa, y desmarcar dos
        // cosas cuesta menos que marcar dieciocho.
        marcado: true,
        enLista: s.enLista,
        vecesPedido: s.vecesPedido,
        ultimaVez: s.ultimaVez,
      };
    }),
  );

  const yaEnPedido = useMemo(() => new Set(renglones.map((r) => r.productId)), [renglones]);
  const candidatos = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    if (!q) return [];
    return catalogo
      .filter((p) => !yaEnPedido.has(p.id) && p.nombre.toLowerCase().includes(q))
      .slice(0, 8);
  }, [busqueda, catalogo, yaEnPedido]);

  const marcados = renglones.filter((r) => r.marcado && cantidadBase(r) !== null);
  const todosMarcados = renglones.length > 0 && renglones.every((r) => r.marcado);
  const total = marcados.reduce((suma, r) => {
    const cantidad = cantidadBase(r);
    const precio = Number(r.precio);
    if (!cantidad || !Number.isFinite(precio) || !r.precio) return suma;
    return suma + cantidad.toNumber() * precio;
  }, 0);

  function cambiar(productId: string, campo: keyof Renglon, valor: string | boolean) {
    setRenglones((previos) =>
      previos.map((r) => (r.productId === productId ? { ...r, [campo]: valor } : r)),
    );
  }

  function marcarTodos(marcado: boolean) {
    setRenglones((previos) => previos.map((r) => ({ ...r, marcado })));
  }

  function agregar(producto: ProductoDelCatalogo) {
    setRenglones((previos) => [
      ...previos,
      {
        productId: producto.id,
        nombre: producto.nombre,
        baseUnit: producto.baseUnit,
        presentaciones: producto.presentaciones,
        presentacionId: producto.presentaciones[0]?.id ?? BASE,
        conteo: "1",
        precio: "",
        precioAnterior: null,
        codigo: "",
        nota: "",
        marcado: true,
        enLista: false,
        vecesPedido: 0,
        ultimaVez: null,
      },
    ]);
    setBusqueda("");
  }

  const payload = JSON.stringify(
    marcados.map((r) => ({
      productId: r.productId,
      quantity: cantidadBase(r)!.toString(),
      presentationLabel: etiqueta(r),
      unitPrice: r.precio,
      supplierCode: r.codigo,
      comment: r.nota,
    })),
  );

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-neutral-200 bg-white p-5 shadow-sm">
        <p className="text-sm font-medium text-neutral-700">Proveedor</p>
        <div className="mt-1 max-w-sm">
          <SearchableSelect
            name="proveedorElegido"
            options={proveedores.map((p) => ({ id: p.id, label: p.nombre }))}
            value={supplierId ?? ""}
            onChange={(id) =>
              router.push(id ? `/orders/proveedor?proveedor=${id}` : "/orders/proveedor")
            }
            placeholder="Escribe el nombre del proveedor..."
          />
        </div>
        {supplierId && (
          <p className="mt-2 text-xs text-neutral-500">
            {origen === "lista"
              ? `Esta es la lista guardada de ${nombreProveedor}. Lo que pidas hoy la actualiza.`
              : origen === "historial"
                ? `Todavia no hay lista guardada de ${nombreProveedor}: esto sale de lo que ya le has comprado. Al guardar el pedido se queda como su lista.`
                : `Nunca se le ha comprado nada a ${nombreProveedor}. Agrega los productos abajo y a partir del proximo pedido salen solos.`}
          </p>
        )}
      </div>

      {!supplierId ? null : (
        <form action={formAction} className="space-y-5">
          <input type="hidden" name="supplierId" value={supplierId} />
          <input type="hidden" name="renglones" value={payload} />

          <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-sm">
            <table className="min-w-full text-sm">
              <thead className="bg-neutral-50 text-left text-xs font-semibold uppercase tracking-wide text-neutral-500">
                <tr>
                  <th className="w-10 px-3 py-3">
                    {renglones.length > 1 && (
                      <input
                        type="checkbox"
                        checked={todosMarcados}
                        ref={(el) => {
                          if (el) el.indeterminate = !todosMarcados && renglones.some((r) => r.marcado);
                        }}
                        onChange={(e) => marcarTodos(e.target.checked)}
                        className="size-4 rounded border-neutral-300"
                        aria-label={todosMarcados ? "Desmarcar todos" : "Marcar todos"}
                        title={todosMarcados ? "Desmarcar todos" : "Marcar todos"}
                      />
                    )}
                  </th>
                  <th className="px-3 py-3">Producto</th>
                  <th className="px-3 py-3">Cuanto</th>
                  <th className="px-3 py-3">Codigo del proveedor</th>
                  <th className="px-3 py-3 text-right">P. unitario</th>
                  <th className="px-3 py-3 text-right">Importe</th>
                  <th className="px-3 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {renglones.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-sm text-neutral-400">
                      Busca abajo los productos que le vas a pedir.
                    </td>
                  </tr>
                )}
                {renglones.map((r) => {
                  const cantidad = cantidadBase(r);
                  const precio = Number(r.precio);
                  const importe =
                    cantidad && r.precio && Number.isFinite(precio) ? cantidad.toNumber() * precio : null;
                  return (
                    <tr key={r.productId} className={r.marcado ? undefined : "opacity-50"}>
                      <td className="px-3 py-2">
                        <input
                          type="checkbox"
                          checked={r.marcado}
                          onChange={(e) => cambiar(r.productId, "marcado", e.target.checked)}
                          className="size-4 rounded border-neutral-300"
                          aria-label={`Pedir ${r.nombre}`}
                        />
                      </td>
                      <td className="px-3 py-2">
                        <p className="font-medium text-neutral-900">{r.nombre}</p>
                        <p className="text-xs text-neutral-400">
                          {r.vecesPedido > 0
                            ? `${r.vecesPedido} ${r.vecesPedido === 1 ? "vez" : "veces"}${
                                r.ultimaVez
                                  ? ` · ultima ${new Date(r.ultimaVez).toLocaleDateString("es-MX", { timeZone: "UTC" })}`
                                  : ""
                              }`
                            : "nuevo en esta lista"}
                        </p>
                        <input
                          value={r.nota}
                          onChange={(e) => cambiar(r.productId, "nota", e.target.value)}
                          placeholder="Nota para el proveedor"
                          className="mt-1 w-full rounded border border-transparent px-1 py-0.5 text-xs text-neutral-600 hover:border-neutral-200 focus:border-neutral-300 focus:outline-none"
                        />
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex gap-1">
                          <input
                            type="number"
                            step="any"
                            min="0"
                            value={r.conteo}
                            onChange={(e) => cambiar(r.productId, "conteo", e.target.value)}
                            className="w-20 rounded-md border border-neutral-200 px-2 py-1.5 text-sm tabular-nums focus:border-neutral-400 focus:outline-none"
                          />
                          <select
                            value={r.presentacionId}
                            onChange={(e) => cambiar(r.productId, "presentacionId", e.target.value)}
                            className="min-w-0 flex-1 rounded-md border border-neutral-200 px-2 py-1.5 text-sm focus:border-neutral-400 focus:outline-none"
                          >
                            {r.presentaciones.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.label}
                              </option>
                            ))}
                            <option value={BASE}>{UNIT_LABELS[r.baseUnit] ?? r.baseUnit}</option>
                          </select>
                        </div>
                        {cantidad && r.presentacionId !== BASE && (
                          <p className="mt-0.5 text-xs text-neutral-400">
                            = {cantidad.toDecimalPlaces(3).toString()} {UNIT_LABELS[r.baseUnit] ?? r.baseUnit}
                          </p>
                        )}
                        {r.marcado && !cantidad && (
                          <p className="mt-0.5 text-xs text-amber-600">
                            Pon cuanto o no se pide.
                          </p>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <input
                          value={r.codigo}
                          onChange={(e) => cambiar(r.productId, "codigo", e.target.value)}
                          placeholder="5008"
                          className="w-24 rounded-md border border-neutral-200 px-2 py-1.5 text-sm tabular-nums focus:border-neutral-400 focus:outline-none"
                        />
                      </td>
                      <td className="px-3 py-2 text-right">
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={r.precio}
                          onChange={(e) => cambiar(r.productId, "precio", e.target.value)}
                          placeholder="—"
                          className="w-24 rounded-md border border-neutral-200 px-2 py-1.5 text-right text-sm tabular-nums focus:border-neutral-400 focus:outline-none"
                        />
                        {cambioDePrecio(r) && (
                          <p
                            className={`mt-0.5 text-xs tabular-nums ${
                              cambioDePrecio(r)!.sube ? "text-red-600" : "text-emerald-700"
                            }`}
                            title={`La ultima vez te lo cobro a ${formatMoney(Number(r.precioAnterior))}`}
                          >
                            {cambioDePrecio(r)!.sube ? "▲" : "▼"} {cambioDePrecio(r)!.pct}% vs.{" "}
                            {formatMoney(Number(r.precioAnterior))}
                          </p>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-neutral-700">
                        {importe === null ? "—" : formatMoney(importe)}
                      </td>
                      <td className="px-3 py-2 text-right">
                        {r.enLista && (
                          <button
                            type="button"
                            disabled={quitando}
                            onClick={() => {
                              if (!confirm(`Sacar "${r.nombre}" de la lista de ${nombreProveedor}?\n\nNo se borra nada de lo ya pedido ni comprado: solo deja de proponerse.`)) return;
                              startQuitar(async () => {
                                await quitarDeListaDeProveedor(supplierId, r.productId);
                                setRenglones((p) => p.filter((x) => x.productId !== r.productId));
                                router.refresh();
                              });
                            }}
                            className="text-xs text-neutral-400 transition-colors hover:text-red-600 disabled:opacity-50"
                            title="Sacar de la lista de este proveedor"
                          >
                            Sacar
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              {total > 0 && (
                <tfoot className="bg-neutral-50">
                  <tr>
                    <td colSpan={5} className="px-3 py-3 text-right text-xs font-semibold uppercase tracking-wide text-neutral-500">
                      Total estimado
                    </td>
                    <td className="px-3 py-3 text-right font-semibold tabular-nums text-neutral-900">
                      {formatMoney(total)}
                    </td>
                    <td />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>

          <div className="rounded-xl border border-neutral-200 bg-white p-5 shadow-sm">
            <label htmlFor="buscar" className="text-sm font-medium text-neutral-700">
              Agregar un producto
            </label>
            <input
              id="buscar"
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              onKeyDown={(e) => {
                // Enter agrega el primero de la lista. Agregar quince productos seguidos a punta
                // de raton es el momento en que uno se rinde y vuelve al cuaderno.
                if (e.key === "Enter" && candidatos[0]) {
                  e.preventDefault();
                  agregar(candidatos[0]);
                }
              }}
              placeholder="Escribe el nombre y dale Enter..."
              autoComplete="off"
              className="mt-1 w-full max-w-md rounded-md border border-neutral-200 px-3 py-2 text-sm shadow-xs focus:border-neutral-400 focus:outline-none"
            />
            {candidatos.length > 0 && (
              <ul className="mt-2 max-w-md divide-y divide-neutral-100 overflow-hidden rounded-lg border border-neutral-200">
                {candidatos.map((p, i) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      onClick={() => agregar(p)}
                      className={`w-full px-3 py-2 text-left text-sm text-neutral-700 hover:bg-neutral-50 ${
                        i === 0 ? "bg-neutral-50 font-medium" : ""
                      }`}
                    >
                      {p.nombre}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="grid gap-4 rounded-xl border border-neutral-200 bg-white p-5 shadow-sm sm:grid-cols-3">
            <p className="sm:col-span-3 text-sm font-medium text-neutral-800">
              Lo que va impreso en la orden de compra
            </p>
            <Campo nombre="expectedDate" etiqueta="Entrega para" tipo="date" porOmision={manana} />
            <Campo nombre="shippingMethod" etiqueta="Forma de entrega" porOmision={valoresPorOmision.embarque} ejemplo="Entregar en domicilio" />
            <Campo nombre="paymentTerms" etiqueta="Forma de pago" porOmision={valoresPorOmision.formaDePago} ejemplo="Credito" />
            <Campo nombre="deliverToName" etiqueta="Entregar a" porOmision={valoresPorOmision.entregarA} ejemplo="Nombre de quien recibe" />
            <Campo nombre="deliveryWindow" etiqueta="Horario" porOmision={valoresPorOmision.horario} ejemplo="Entrega en horario de 1 a 2 pm" />
            <Campo nombre="comment" etiqueta="Notas y comentarios" ejemplo="Manda la factura el mismo dia" />
            <p className="sm:col-span-3 text-xs text-neutral-500">
              Lo que dejes en blanco no se imprime. Lo que ya viene lleno sale de Configuracion
              &gt; Orden de compra, y el bloque FACTURAR A (razon social, RFC y domicilio fiscal)
              de Configuracion &gt; Datos fiscales.
            </p>
          </div>

          {state.error && <p className="text-sm text-red-600">{state.error}</p>}

          <div className="flex items-center gap-3">
            <button
              type="submit"
              disabled={pending || marcados.length === 0}
              className="rounded-md bg-neutral-900 px-3.5 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-neutral-800 disabled:opacity-50"
            >
              {pending
                ? "Creando..."
                : `Crear pedido de ${marcados.length} ${marcados.length === 1 ? "producto" : "productos"}`}
            </button>
            <span className="text-xs text-neutral-500">
              Se guarda tambien como la lista de este proveedor.
            </span>
          </div>
        </form>
      )}
    </div>
  );
}

function Campo({
  nombre,
  etiqueta: texto,
  porOmision,
  ejemplo,
  tipo = "text",
}: {
  nombre: string;
  etiqueta: string;
  porOmision?: string;
  ejemplo?: string;
  tipo?: string;
}) {
  return (
    <label className="space-y-1">
      <span className="text-sm font-medium text-neutral-700">{texto}</span>
      <input
        name={nombre}
        type={tipo}
        defaultValue={porOmision}
        placeholder={ejemplo}
        className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm shadow-xs focus:border-neutral-400 focus:outline-none"
      />
    </label>
  );
}
