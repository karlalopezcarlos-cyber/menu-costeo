"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { formatMoney } from "@/lib/format";
import { conIva } from "@/lib/taxes";
import { deleteOtroIngreso } from "./actions";

export type OtroIngresoRow = {
  id: string;
  dateLabel: string;
  concept: string;
  grupo: string | null;
  invoiceFolio: string | null;
  /** El monto capturado, SIN IVA: es el que entra al Estado de Resultados. */
  amount: number;
  /** La tasa congelada al capturar, en por ciento. Cero en los ingresos sin IVA. */
  ivaRate: number;
  /** La cuenta a la que entro el dinero, cuando se eligio una al capturarlo. */
  cuenta: string | null;
  /** Un movimiento conciliado ya no se puede borrar desde aqui. */
  conciliado: boolean;
  capturedBy: string | null;
  comment: string | null;
};

export default function OtrosIngresosTable({ rows }: { rows: OtroIngresoRow[] }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [search, setSearch] = useState("");
  const [grupoFilter, setGrupoFilter] = useState("all");
  const [error, setError] = useState<string | null>(null);

  const grupos = useMemo(
    () => [...new Set(rows.map((r) => r.grupo).filter((g): g is string => !!g))].sort(),
    [rows],
  );

  const visibles = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((row) => {
      if (
        q &&
        !row.concept.toLowerCase().includes(q) &&
        !(row.invoiceFolio ?? "").toLowerCase().includes(q) &&
        !(row.comment ?? "").toLowerCase().includes(q)
      ) {
        return false;
      }
      if (grupoFilter === "none" && row.grupo !== null) return false;
      if (grupoFilter !== "all" && grupoFilter !== "none" && row.grupo !== grupoFilter) {
        return false;
      }
      return true;
    });
  }, [rows, search, grupoFilter]);

  // El subtotal es lo que llega al reporte; el total es lo que entro a la caja. Se muestran los
  // dos porque son dos preguntas distintas y la diferencia es impuesto que no es del negocio.
  const subtotal = visibles.reduce((sum, row) => sum + row.amount, 0);
  const totalIva = visibles.reduce((sum, row) => sum + (row.amount * row.ivaRate) / 100, 0);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar concepto, folio o comentario..."
          className="w-full max-w-xs rounded-md border border-neutral-200 px-3 py-2 text-sm"
        />
        <select
          value={grupoFilter}
          onChange={(e) => setGrupoFilter(e.target.value)}
          className="rounded-md border border-neutral-200 px-3 py-2 text-sm"
        >
          <option value="all">Todos los grupos</option>
          {grupos.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
          <option value="none">Sin grupo</option>
        </select>
        {(search || grupoFilter !== "all") && (
          <button
            type="button"
            onClick={() => {
              setSearch("");
              setGrupoFilter("all");
            }}
            className="text-sm text-neutral-500 hover:underline"
          >
            Quitar filtros
          </button>
        )}
        <div className="ml-auto text-right">
          <p className="text-xs font-medium text-neutral-500">Filtrado, sin IVA</p>
          <p className="text-lg font-semibold tabular-nums text-neutral-900">
            {formatMoney(subtotal)}
          </p>
          {totalIva > 0 && (
            <p className="text-xs text-neutral-500">
              + {formatMoney(totalIva)} de IVA · {formatMoney(subtotal + totalIva)} entraron
            </p>
          )}
        </div>
      </div>

      {error && (
        <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}

      <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-sm">
        <table className="w-full text-sm">
          <thead className="border-b border-neutral-200 bg-neutral-50 text-left text-neutral-500">
            <tr>
              <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">
                Fecha
              </th>
              <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">
                Grupo
              </th>
              <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">
                Concepto
              </th>
              <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">
                Factura
              </th>
              <th className="px-4 py-3 text-right text-[11px] font-semibold uppercase tracking-[0.08em]">
                Monto
              </th>
              <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">
                Capturo
              </th>
              <th className="px-4 py-3"></th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-10 text-center text-sm text-neutral-400">
                  No hay otros ingresos en este periodo.
                </td>
              </tr>
            )}
            {rows.length > 0 && visibles.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-10 text-center text-sm text-neutral-400">
                  Ningun ingreso coincide con los filtros.
                </td>
              </tr>
            )}
            {visibles.map((row) => (
              <tr
                key={row.id}
                className="border-t border-neutral-100 align-top transition-colors hover:bg-neutral-50"
              >
                <td className="px-4 py-3 text-neutral-500">{row.dateLabel}</td>
                <td className="px-4 py-3 text-neutral-600">{row.grupo ?? "—"}</td>
                <td className="px-4 py-3">
                  <p className="text-neutral-900">{row.concept}</p>
                  {row.comment && <p className="text-xs text-neutral-500">{row.comment}</p>}
                  {row.cuenta ? (
                    <p className="text-xs text-emerald-700">
                      Entro a {row.cuenta}
                      {row.conciliado && " · conciliado"}
                    </p>
                  ) : (
                    <p className="text-xs text-neutral-400">Todavia no cae el dinero</p>
                  )}
                </td>
                <td className="px-4 py-3 text-neutral-500">{row.invoiceFolio ?? "—"}</td>
                <td className="px-4 py-3 text-right font-medium tabular-nums text-neutral-900">
                  {formatMoney(row.amount)}
                  {row.ivaRate > 0 && (
                    <p className="text-xs font-normal text-neutral-400">
                      + IVA {row.ivaRate}% = {formatMoney(conIva(row.amount, row.ivaRate))}
                    </p>
                  )}
                </td>
                <td className="px-4 py-3 text-neutral-500">{row.capturedBy ?? "—"}</td>
                <td className="px-4 py-3 text-right">
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => {
                      if (
                        !confirm(
                          `¿Eliminar el ingreso "${row.concept}" por ${formatMoney(row.amount)}?`,
                        )
                      ) {
                        return;
                      }
                      setError(null);
                      startTransition(async () => {
                        const resultado = await deleteOtroIngreso(row.id);
                        if (resultado?.error) {
                          setError(resultado.error);
                          return;
                        }
                        router.refresh();
                      });
                    }}
                    className="text-xs text-neutral-400 transition-colors hover:text-red-600 disabled:opacity-50"
                  >
                    Eliminar
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
