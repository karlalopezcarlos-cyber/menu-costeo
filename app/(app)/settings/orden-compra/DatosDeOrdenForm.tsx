"use client";

import { useActionState } from "react";
import { guardarDatosDeOrden, type DatosOrdenState } from "./actions";

export type DatosDeOrden = {
  orderPhone: string;
  fiscalAddress: string;
  deliveryAddress: string;
  defaultDeliverToName: string;
  defaultDeliveryWindow: string;
  defaultShippingMethod: string;
};

const vacio: DatosOrdenState = {};

export default function DatosDeOrdenForm({
  sucursalName,
  valores,
}: {
  sucursalName: string;
  valores: DatosDeOrden;
}) {
  const [state, formAction, pending] = useActionState(guardarDatosDeOrden, vacio);

  return (
    <form action={formAction} className="space-y-5">
      <div className="space-y-4 rounded-xl border border-neutral-200 bg-white p-5 shadow-sm">
        <p className="text-sm font-medium text-neutral-800">Encabezado</p>
        <Campo
          nombre="orderPhone"
          etiqueta="Telefono para pedidos"
          valor={valores.orderPhone}
          ejemplo="Tel. 33 1234 5678"
          ayuda="Va debajo del domicilio, para que el proveedor sepa a donde llamar si algo no cuadra."
        />
        <CampoLargo
          nombre="fiscalAddress"
          etiqueta="Domicilio fiscal (FACTURAR A)"
          valor={valores.fiscalAddress}
          ejemplo={"AV. VALLARTA 1234\nCOL. AMERICANA\nGUADALAJARA, JAL."}
          ayuda="El domicilio con el que te factura el proveedor. Un renglon por linea: asi se imprime. El codigo postal y el RFC se toman de Datos fiscales."
        />
        <CampoLargo
          nombre="deliveryAddress"
          etiqueta="Domicilio de entrega"
          valor={valores.deliveryAddress}
          ejemplo={"CALLE LIBERTAD 500\nCOL. CENTRO"}
          ayuda="Donde se deja la mercancia, si es distinto del domicilio del negocio. En blanco se imprime el del negocio."
        />
      </div>

      <div className="grid gap-4 rounded-xl border border-neutral-200 bg-white p-5 shadow-sm sm:grid-cols-3">
        <p className="text-sm font-medium text-neutral-800 sm:col-span-3">
          Lo que se propone en cada pedido nuevo
        </p>
        <Campo
          nombre="defaultDeliverToName"
          etiqueta="Entregar a"
          valor={valores.defaultDeliverToName}
          ejemplo="Nombre de quien recibe"
        />
        <Campo
          nombre="defaultDeliveryWindow"
          etiqueta="Horario de entrega"
          valor={valores.defaultDeliveryWindow}
          ejemplo="Entrega en horario de 1 a 2 pm"
        />
        <Campo
          nombre="defaultShippingMethod"
          etiqueta="Embarque"
          valor={valores.defaultShippingMethod}
          ejemplo="Entregar en domicilio"
        />
        <p className="text-xs text-neutral-500 sm:col-span-3">
          Son solo la propuesta: en cada pedido se pueden cambiar sin tocar esto.
        </p>
      </div>

      {state.error && <p className="text-sm text-red-600">{state.error}</p>}
      {state.ok && !pending && (
        <p className="text-sm text-emerald-700">
          Guardado. Las ordenes de {sucursalName} ya salen con estos datos.
        </p>
      )}

      <button
        type="submit"
        disabled={pending}
        className="rounded-md bg-neutral-900 px-3.5 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-neutral-800 disabled:opacity-50"
      >
        {pending ? "Guardando..." : "Guardar"}
      </button>
    </form>
  );
}

function Campo({
  nombre,
  etiqueta,
  valor,
  ejemplo,
  ayuda,
}: {
  nombre: string;
  etiqueta: string;
  valor: string;
  ejemplo?: string;
  ayuda?: string;
}) {
  return (
    <div className="space-y-1">
      <label htmlFor={nombre} className="text-sm font-medium text-neutral-700">
        {etiqueta}
      </label>
      <input
        id={nombre}
        name={nombre}
        defaultValue={valor}
        placeholder={ejemplo}
        className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
      />
      {ayuda && <p className="text-xs text-neutral-500">{ayuda}</p>}
    </div>
  );
}

function CampoLargo({
  nombre,
  etiqueta,
  valor,
  ejemplo,
  ayuda,
}: {
  nombre: string;
  etiqueta: string;
  valor: string;
  ejemplo?: string;
  ayuda?: string;
}) {
  return (
    <div className="space-y-1">
      <label htmlFor={nombre} className="text-sm font-medium text-neutral-700">
        {etiqueta}
      </label>
      <textarea
        id={nombre}
        name={nombre}
        rows={3}
        defaultValue={valor}
        placeholder={ejemplo}
        className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
      />
      {ayuda && <p className="text-xs text-neutral-500">{ayuda}</p>}
    </div>
  );
}
