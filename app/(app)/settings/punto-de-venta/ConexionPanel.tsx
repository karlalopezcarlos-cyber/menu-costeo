"use client";

import { useState, useTransition } from "react";
import { cambiarEstado, generarLlave } from "./actions";

export type Conexion = {
  token: string;
  activa: boolean;
  idEmpresa: string | null;
  ultimoEnvio: string | null;
};

function Campo({ etiqueta, valor, ayuda }: { etiqueta: string; valor: string; ayuda?: string }) {
  const [copiado, setCopiado] = useState(false);

  return (
    <div className="space-y-1">
      <label className="text-sm font-medium text-neutral-700">{etiqueta}</label>
      <div className="flex items-center gap-2">
        <input
          readOnly
          value={valor}
          onFocus={(e) => e.currentTarget.select()}
          className="w-full rounded-md border border-neutral-200 bg-neutral-50 px-3 py-2 font-mono text-xs text-neutral-800"
        />
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard.writeText(valor).then(() => {
              setCopiado(true);
              setTimeout(() => setCopiado(false), 1500);
            });
          }}
          className="shrink-0 rounded-md border border-neutral-200 px-3 py-2 text-sm text-neutral-600 transition-colors hover:bg-neutral-50"
        >
          {copiado ? "Copiado" : "Copiar"}
        </button>
      </div>
      {ayuda && <p className="text-xs text-neutral-500">{ayuda}</p>}
    </div>
  );
}

export default function ConexionPanel({
  conexion,
  url,
  sucursalName,
  esDueno,
}: {
  conexion: Conexion | null;
  url: string;
  sucursalName: string;
  esDueno: boolean;
}) {
  const [pendiente, empezar] = useTransition();
  const [mensaje, setMensaje] = useState<{ error?: string; aviso?: string }>({});
  const [confirmando, setConfirmando] = useState(false);

  if (!esDueno) {
    return (
      <p className="text-sm text-neutral-500">
        Solo el dueno de la cuenta puede ver y cambiar la llave del punto de venta.
      </p>
    );
  }

  if (!conexion) {
    return (
      <div className="space-y-3 rounded-xl border border-neutral-200 bg-white p-5 shadow-sm">
        <p className="text-sm text-neutral-600">
          <strong>{sucursalName}</strong> todavia no tiene conexion con su punto de venta.
        </p>
        <button
          type="button"
          disabled={pendiente}
          onClick={() =>
            empezar(async () => {
              setMensaje(await generarLlave());
            })
          }
          className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-neutral-800 disabled:opacity-50"
        >
          {pendiente ? "Generando..." : "Generar la llave"}
        </button>
        {mensaje.error && <p className="text-sm text-red-600">{mensaje.error}</p>}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="space-y-4 rounded-xl border border-neutral-200 bg-white p-5 shadow-sm">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-neutral-700">
              Conexion de {sucursalName}
              {!conexion.activa && <span className="ml-2 text-xs text-amber-600">(apagada)</span>}
            </p>
            <p className="text-xs text-neutral-500">
              {conexion.ultimoEnvio
                ? `Ultimo envio: ${conexion.ultimoEnvio}`
                : "Todavia no llega ningun envio."}
              {conexion.idEmpresa && ` · Caja: ${conexion.idEmpresa}`}
            </p>
          </div>
          <button
            type="button"
            disabled={pendiente}
            onClick={() =>
              empezar(async () => {
                setMensaje(await cambiarEstado(!conexion.activa));
              })
            }
            className="shrink-0 rounded-md border border-neutral-200 px-3 py-1.5 text-sm text-neutral-600 transition-colors hover:bg-neutral-50 disabled:opacity-50"
          >
            {conexion.activa ? "Apagar" : "Encender"}
          </button>
        </div>

        <Campo
          etiqueta="URL de conexion"
          valor={url}
          ayuda="Va en el renglon Ventas-ERP, con metodo POST y application/json. Tiene que llevar el www."
        />
        <Campo etiqueta="KEY (del encabezado)" valor="x-api-key" />
        <Campo
          etiqueta="VALUE (la llave)"
          valor={conexion.token}
          ayuda="Catalogo Ventas-ERP, TIPO Encabezado. No la mandes por WhatsApp: quien la tenga puede dejar ventas en esta sucursal."
        />
      </div>

      <div className="rounded-xl border border-neutral-200 bg-white p-5 shadow-sm">
        <p className="text-sm font-medium text-neutral-700">Cambiar la llave</p>
        <p className="mt-1 text-xs text-neutral-500">
          La caja va a dejar de mandar hasta que alguien vaya a teclear la nueva. Hazlo solo si
          crees que la llave se filtro.
        </p>
        {confirmando ? (
          <div className="mt-3 flex items-center gap-3">
            <button
              type="button"
              disabled={pendiente}
              onClick={() =>
                empezar(async () => {
                  setMensaje(await generarLlave());
                  setConfirmando(false);
                })
              }
              className="rounded-md bg-red-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-red-700 disabled:opacity-50"
            >
              {pendiente ? "Cambiando..." : "Si, cambiarla"}
            </button>
            <button
              type="button"
              onClick={() => setConfirmando(false)}
              className="text-sm text-neutral-500 hover:underline"
            >
              Mejor no
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmando(true)}
            className="mt-3 rounded-md border border-neutral-200 px-4 py-2 text-sm text-neutral-600 transition-colors hover:bg-neutral-50"
          >
            Cambiar la llave
          </button>
        )}
      </div>

      {mensaje.error && <p className="text-sm text-red-600">{mensaje.error}</p>}
      {mensaje.aviso && <p className="text-sm text-amber-700">{mensaje.aviso}</p>}
    </div>
  );
}
