"use client";

import { useMemo, useState } from "react";

import type { Combinacion, Extra } from "@/lib/ventas/combinaciones";

function money(n: number): string {
  return `$${n.toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

type Orden = "costoTotal" | "costoUnitario" | "cantidad" | "utilidadPct" | "nombre";

export default function CombinacionesTable({
  combinaciones,
  extras,
}: {
  combinaciones: Combinacion[];
  extras: Extra[];
}) {
  const [busqueda, setBusqueda] = useState("");
  const [proteina, setProteina] = useState<"" | "ALITA" | "BONELESS">("");
  const [sabor, setSabor] = useState("");
  const [orden, setOrden] = useState<Orden>("costoTotal");
  const [soloSinVender, setSoloSinVender] = useState(false);
  const haySinVender = combinaciones.some((c) => c.cantidad === 0);

  const sabores = useMemo(
    () => [...new Set(combinaciones.map((c) => c.sabor))].sort(),
    [combinaciones],
  );

  const filtradas = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    const lista = combinaciones.filter((c) => {
      if (proteina && c.proteina !== proteina) return false;
      if (sabor && c.sabor !== sabor) return false;
      if (q && !c.etiqueta.toLowerCase().includes(q)) return false;
      if (soloSinVender && c.cantidad > 0) return false;
      return true;
    });
    return [...lista].sort((a, b) => {
      switch (orden) {
        case "cantidad":
          return b.cantidad - a.cantidad;
        case "costoUnitario":
          return b.costoUnitario - a.costoUnitario;
        case "utilidadPct":
          // Las que no tienen precio se van al final: no es que su utilidad sea cero, es que
          // no se sabe, y mezclarlas con las malas de verdad escondería a las malas.
          if (a.utilidadPct === null && b.utilidadPct === null) return 0;
          if (a.utilidadPct === null) return 1;
          if (b.utilidadPct === null) return -1;
          return a.utilidadPct - b.utilidadPct;
        case "nombre":
          return a.etiqueta.localeCompare(b.etiqueta);
        default:
          return b.costoTotal - a.costoTotal;
      }
    });
  }, [combinaciones, busqueda, proteina, sabor, orden, soloSinVender]);

  const totalFiltrado = filtradas.reduce((t, c) => t + c.costoTotal, 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="search"
          value={busqueda}
          onChange={(e) => setBusqueda(e.target.value)}
          placeholder="Buscar combinacion..."
          className="w-56 rounded-md border border-neutral-200 px-3 py-1.5 text-sm"
        />
        <select
          value={proteina}
          onChange={(e) => setProteina(e.target.value as "" | "ALITA" | "BONELESS")}
          className="rounded-md border border-neutral-200 px-3 py-1.5 text-sm"
        >
          <option value="">Alitas y boneless</option>
          <option value="ALITA">Solo alitas</option>
          <option value="BONELESS">Solo boneless</option>
        </select>
        <select
          value={sabor}
          onChange={(e) => setSabor(e.target.value)}
          className="rounded-md border border-neutral-200 px-3 py-1.5 text-sm"
        >
          <option value="">Todos los sabores</option>
          {sabores.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <select
          value={orden}
          onChange={(e) => setOrden(e.target.value as Orden)}
          className="rounded-md border border-neutral-200 px-3 py-1.5 text-sm"
        >
          <option value="costoTotal">Lo que mas costo</option>
          <option value="costoUnitario">Lo mas caro por pieza vendida</option>
          <option value="cantidad">Lo que mas se vendio</option>
          <option value="utilidadPct">La utilidad mas baja</option>
          <option value="nombre">Por nombre</option>
        </select>
        {haySinVender && (
          <label className="flex items-center gap-2 text-sm text-neutral-700">
            <input
              type="checkbox"
              checked={soloSinVender}
              onChange={(e) => setSoloSinVender(e.target.checked)}
              className="size-4"
            />
            Solo las que no se vendieron
          </label>
        )}
        <span className="ml-auto text-sm text-neutral-500">
          {filtradas.length} combinaciones · {money(totalFiltrado)} de costo
        </span>
      </div>

      <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-sm">
        <table className="w-full text-sm">
          <thead className="border-b border-neutral-200 bg-neutral-50 text-left text-neutral-500">
            <tr>
              <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">Combinacion</th>
              <th className="px-4 py-3 text-right text-[11px] font-semibold uppercase tracking-[0.08em]">Veces</th>
              <th className="px-4 py-3 text-right text-[11px] font-semibold uppercase tracking-[0.08em]">Costo c/u</th>
              <th className="px-4 py-3 text-right text-[11px] font-semibold uppercase tracking-[0.08em]">Precio</th>
              <th className="px-4 py-3 text-right text-[11px] font-semibold uppercase tracking-[0.08em]">Utilidad</th>
              <th className="px-4 py-3 text-right text-[11px] font-semibold uppercase tracking-[0.08em]">% util.</th>
              <th className="px-4 py-3 text-right text-[11px] font-semibold uppercase tracking-[0.08em]">Costo total</th>
            </tr>
          </thead>
          <tbody>
            {filtradas.map((c) => (
              <tr key={c.etiqueta} className="border-t border-neutral-100 hover:bg-neutral-50">
                <td className="px-4 py-3">
                  <div className="font-medium text-neutral-900">{c.etiqueta}</div>
                  <div className="text-xs text-neutral-400">
                    {c.gramos} g de salsa · {c.gramosPorPieza.toFixed(1)} g por pieza
                  </div>
                </td>
                <td className="px-4 py-3 text-right tabular-nums">
                  {c.cantidad === 0 ? (
                    <span className="text-neutral-300" title="No se vendio en este periodo">
                      0
                    </span>
                  ) : (
                    c.cantidad
                  )}
                </td>
                <td className="px-4 py-3 text-right tabular-nums">{money(c.costoUnitario)}</td>
                <td className="px-4 py-3 text-right tabular-nums">
                  {c.precio === null ? (
                    <span className="text-neutral-300">sin precio</span>
                  ) : (
                    <span title={c.precioAproximado ? "Sacado por regla de tres: esa presentacion no tiene precio propio" : undefined}>
                      {c.precioAproximado ? "~" : ""}
                      {money(c.precio)}
                    </span>
                  )}
                </td>
                <td className="px-4 py-3 text-right tabular-nums">
                  {c.utilidad === null ? (
                    <span className="text-neutral-300">-</span>
                  ) : (
                    <span className={c.utilidad < 0 ? "text-red-600" : "text-neutral-900"}>
                      {money(c.utilidad)}
                    </span>
                  )}
                </td>
                <td className="px-4 py-3 text-right tabular-nums">
                  {c.utilidadPct === null ? (
                    <span className="text-neutral-300">-</span>
                  ) : (
                    <span
                      className={
                        c.utilidadPct < 0
                          ? "font-medium text-red-600"
                          : c.utilidadPct < 60
                            ? "font-medium text-amber-700"
                            : "font-medium text-emerald-700"
                      }
                    >
                      {c.utilidadPct.toFixed(1)}%
                    </span>
                  )}
                </td>
                <td className="px-4 py-3 text-right font-medium tabular-nums">{money(c.costoTotal)}</td>
              </tr>
            ))}
            {filtradas.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-sm text-neutral-400">
                  No hay combinaciones con esos filtros.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {extras.length > 0 && (
        <div className="space-y-2">
          <h2 className="text-sm font-semibold text-neutral-700">
            Lo demas que se agrego (aderezos, papas, empaque)
          </h2>
          <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-sm">
            <table className="w-full text-sm">
              <thead className="border-b border-neutral-200 bg-neutral-50 text-left text-neutral-500">
                <tr>
                  <th className="px-4 py-2 text-[11px] font-semibold uppercase tracking-[0.08em]">Concepto</th>
                  <th className="px-4 py-2 text-right text-[11px] font-semibold uppercase tracking-[0.08em]">Veces</th>
                  <th className="px-4 py-2 text-right text-[11px] font-semibold uppercase tracking-[0.08em]">Costo c/u</th>
                  <th className="px-4 py-2 text-right text-[11px] font-semibold uppercase tracking-[0.08em]">Costo total</th>
                </tr>
              </thead>
              <tbody>
                {extras.map((e) => (
                  <tr key={e.nombre} className="border-t border-neutral-100 hover:bg-neutral-50">
                    <td className="px-4 py-2">{e.nombre}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{e.cantidad}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{money(e.costoUnitario)}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{money(e.costoTotal)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
