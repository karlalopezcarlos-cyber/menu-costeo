"use client";

import { useActionState, useState } from "react";
import BotonDeEnvio from "../../../../_components/BotonDeEnvio";

function hoyEnMexico(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date());
}

function Columna({
  id,
  etiqueta,
  headers,
}: {
  id: string;
  etiqueta: string;
  headers: string[];
}) {
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="text-sm font-medium text-neutral-700">
        {etiqueta}
      </label>
      <select
        id={id}
        name={id}
        required
        className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
      >
        {headers.map((h) => (
          <option key={h} value={h}>
            {h}
          </option>
        ))}
      </select>
    </div>
  );
}

/**
 * Que columna del archivo es cada dato, y de que dia es la venta.
 *
 * La fecha es la unica de las cuatro que puede no venir en el archivo: hay reportes del punto
 * de venta que salen de un solo dia y no repiten la fecha en cada renglon, y para cargarlos
 * habia que abrir el Excel y escribirla 147 veces. Por eso aqui se puede decir el dia una sola
 * vez. Las otras tres si tienen que venir en el archivo: cambian renglon por renglon.
 */
export default function MapeoDeColumnas({
  accion,
  headers,
  filas,
}: {
  accion: (prev: { error?: string } | undefined, formData: FormData) => Promise<{ error?: string }>;
  headers: string[];
  filas: number;
}) {
  const [modo, setModo] = useState<"columna" | "fija">("columna");
  const [state, formAction] = useActionState(accion, {});

  return (
    <form action={formAction} className="space-y-5 rounded-xl border border-neutral-200 bg-white p-5 shadow-sm">
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-neutral-700">De que dia es esta venta</legend>
        <label className="flex items-start gap-2 text-sm text-neutral-700">
          <input
            type="radio"
            name="modoFecha"
            value="columna"
            checked={modo === "columna"}
            onChange={() => setModo("columna")}
            className="mt-1"
          />
          <span>
            Viene en una columna del archivo
            <span className="block text-xs text-neutral-500">
              Cada renglon trae su fecha. Es lo normal cuando el reporte abarca varios dias.
            </span>
          </span>
        </label>
        <label className="flex items-start gap-2 text-sm text-neutral-700">
          <input
            type="radio"
            name="modoFecha"
            value="fija"
            checked={modo === "fija"}
            onChange={() => setModo("fija")}
            className="mt-1"
          />
          <span>
            Todo el archivo es de un solo dia
            <span className="block text-xs text-neutral-500">
              Los {filas} renglones se guardan con la fecha que elijas, sin tocar el Excel.
            </span>
          </span>
        </label>
      </fieldset>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {modo === "columna" ? (
          <Columna id="dateHeader" etiqueta="Columna de fecha" headers={headers} />
        ) : (
          <div className="space-y-1">
            <label htmlFor="fechaFija" className="text-sm font-medium text-neutral-700">
              Dia de la venta
            </label>
            <input
              id="fechaFija"
              name="fechaFija"
              type="date"
              required
              defaultValue={hoyEnMexico()}
              className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
            />
          </div>
        )}
        <Columna id="nameHeader" etiqueta="Columna de platillo" headers={headers} />
        <Columna id="qtyHeader" etiqueta="Columna de cantidad vendida" headers={headers} />
        <Columna id="priceHeader" etiqueta="Columna de precio" headers={headers} />
      </div>

      {/* Procesar tarda: hay que emparejar cada renglon contra el catalogo. Sin esta senal la
          pantalla se ve igual que antes del clic y la gente vuelve a darle. */}
      <BotonDeEnvio
        trabajando="Procesando el archivo..."
        aviso={`Son ${filas} filas: puede tardar un poco. No cierres la pantalla ni vuelvas a darle.`}
      >
        Procesar archivo
      </BotonDeEnvio>
      {state?.error && <p className="text-sm text-red-600">{state.error}</p>}
    </form>
  );
}
