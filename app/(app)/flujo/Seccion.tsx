"use client";

import { useState } from "react";
import { formatMoney } from "@/lib/format";
import type { RenglonDeFlujo, SeccionDeFlujo } from "@/lib/flujo-de-efectivo";

/**
 * Una seccion que se abre y se cierra: Proveedores, Gastos, Traspasos.
 *
 * Cerrada muestra solo su total. Un restaurante con cuarenta proveedores convierte el reporte
 * en una lista de cuarenta renglones donde ya no se ve lo unico que casi siempre se busca, que
 * es si el mes dio o quito dinero. Abierta se ve a quien se le fue.
 *
 * Es un `tbody` aparte y no un `details`: dentro de una tabla, `details` no puede envolver
 * renglones sin romper la alineacion de las columnas.
 */
export default function Seccion({
  seccion,
  cuentas,
  conTotal,
  abiertaPorOmision = false,
}: {
  seccion: SeccionDeFlujo;
  cuentas: { id: string; etiqueta: string }[];
  conTotal: boolean;
  abiertaPorOmision?: boolean;
}) {
  const [abierta, setAbierta] = useState(abiertaPorOmision);
  const hayDetalle = seccion.renglones.length > 0;

  return (
    <tbody>
      <tr className="border-t border-neutral-100">
        <td className="px-2 py-2">
          <button
            type="button"
            onClick={() => setAbierta((v) => !v)}
            disabled={!hayDetalle}
            className="inline-flex items-center gap-1.5 font-medium text-neutral-800 disabled:text-neutral-400"
          >
            <span
              className={`inline-block text-[10px] text-neutral-400 transition-transform ${
                abierta ? "rotate-90" : ""
              }`}
              aria-hidden="true"
            >
              ▶
            </span>
            {seccion.label}
            {hayDetalle && (
              <span className="text-xs font-normal text-neutral-400">
                ({seccion.renglones.length})
              </span>
            )}
          </button>
        </td>
        <Montos renglon={seccion.total} cuentas={cuentas} conTotal={conTotal} negrita />
      </tr>

      {abierta &&
        seccion.renglones.map((renglon) => (
          <tr key={renglon.key} className="border-t border-neutral-50 bg-neutral-50/40 text-neutral-600">
            <td className="py-1.5 pl-8 pr-2 text-xs">{renglon.label}</td>
            <Montos renglon={renglon} cuentas={cuentas} conTotal={conTotal} tenue />
          </tr>
        ))}
    </tbody>
  );
}

export function Montos({
  renglon,
  cuentas,
  conTotal,
  negrita = false,
  tenue = false,
}: {
  renglon: RenglonDeFlujo;
  cuentas: { id: string }[];
  conTotal: boolean;
  negrita?: boolean;
  tenue?: boolean;
}) {
  // Las clases van completas y no armadas con una plantilla: Tailwind lee el archivo como
  // texto, y una clase que solo existe al ejecutarse no llega nunca a la hoja de estilos.
  const base = tenue
    ? "px-3 py-1.5 text-right tabular-nums text-xs"
    : "px-3 py-2 text-right tabular-nums";
  return (
    <>
      {cuentas.map((c) => {
        const valor = renglon.porCuenta[c.id] ?? 0;
        return (
          <td key={c.id} className={`${base} ${valor < 0 ? "text-red-600" : ""}`}>
            {/* El cero se pinta tenue: en una tabla de doce columnas, los ceros son ruido y lo
                que se busca es donde SI hubo movimiento. */}
            <span className={valor === 0 ? "text-neutral-300" : ""}>{formatMoney(valor)}</span>
          </td>
        );
      })}
      {conTotal && (
        <td
          className={`${base} border-l border-neutral-200 ${negrita ? "font-semibold" : ""} ${
            renglon.total < 0 ? "text-red-600" : ""
          }`}
        >
          <span className={renglon.total === 0 ? "text-neutral-300" : ""}>
            {formatMoney(renglon.total)}
          </span>
        </td>
      )}
    </>
  );
}
