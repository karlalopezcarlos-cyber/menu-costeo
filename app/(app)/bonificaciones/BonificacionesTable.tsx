"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { formatMoney } from "@/lib/format";

export type BonificacionRow = {
  id: string;
  folio: number;
  folioLabel: string;
  /** El folio del papel del proveedor, cuando lo capturaron. */
  invoiceFolio: string;
  /** El dia en yyyy-mm-dd, para ordenar sin volver a parsear la fecha. */
  fechaISO: string;
  fechaLabel: string;
  productName: string;
  supplierName: string;
  almacenName: string;
  cantidadLabel: string;
  unitLabel: string;
  unitCost: number;
  total: number;
  usuario: string;
  comment: string;
};

type Campo =
  | "folio"
  | "fecha"
  | "producto"
  | "proveedor"
  | "almacen"
  | "cantidad"
  | "unitCost"
  | "total"
  | "usuario";

function valorDe(row: BonificacionRow, campo: Campo): string | number {
  switch (campo) {
    case "folio":
      return row.folio;
    case "fecha":
      return `${row.fechaISO} ${String(row.folio).padStart(8, "0")}`;
    case "producto":
      return row.productName;
    case "proveedor":
      return row.supplierName;
    case "almacen":
      return row.almacenName;
    case "cantidad":
      return row.cantidadLabel;
    case "unitCost":
      return row.unitCost;
    case "total":
      return row.total;
    case "usuario":
      return row.usuario;
  }
}

/**
 * Un encabezado que ordena al hacerle click.
 *
 * Vive a nivel de modulo y no dentro del componente a proposito: definido adentro se vuelve a
 * crear en cada render, y React entonces desmonta y vuelve a montar cada encabezado cada vez que
 * se ordena. Se ve igual y funciona, pero tira el foco del teclado en cada click.
 */
function Th({
  campo,
  orden,
  onOrdenar,
  children,
  alinearDerecha,
}: {
  campo: Campo;
  orden: { campo: Campo; asc: boolean };
  onOrdenar: (campo: Campo) => void;
  children: React.ReactNode;
  alinearDerecha?: boolean;
}) {
  const activa = orden.campo === campo;
  return (
    <th
      aria-sort={activa ? (orden.asc ? "ascending" : "descending") : "none"}
      className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]"
    >
      <button
        type="button"
        onClick={() => onOrdenar(campo)}
        className={`flex w-full items-center gap-1 uppercase transition-colors hover:text-neutral-800 ${
          alinearDerecha ? "justify-end" : ""
        } ${activa ? "text-neutral-800" : ""}`}
      >
        {children}
        <span className={activa ? "text-brand-600" : "text-transparent"}>
          {activa && !orden.asc ? "▼" : "▲"}
        </span>
      </button>
    </th>
  );
}

/**
 * La tabla de bonificaciones.
 *
 * Solo ordena: filtrar ya paso en la base de datos (ver page.tsx). Por eso el conteo y el total
 * que se muestran son los de la BUSQUEDA COMPLETA y no los de lo que se alcanzo a traer -- con
 * el tope de renglones, un total sumado aqui seria menor que lo filtrado y nadie lo notaria.
 */
export default function BonificacionesTable({
  rows,
  totalFiltrado,
  cuantasFiltradas,
  recortada,
  rowLimit,
}: {
  rows: BonificacionRow[];
  totalFiltrado: number;
  cuantasFiltradas: number;
  recortada: boolean;
  rowLimit: number;
}) {
  const [orden, setOrden] = useState<{ campo: Campo; asc: boolean }>({ campo: "fecha", asc: false });

  function ordenarPor(campo: Campo) {
    setOrden((previo) =>
      previo.campo === campo
        ? { campo, asc: !previo.asc }
        : // Los numeros y las fechas arrancan de mayor a menor; el texto, alfabetico.
          { campo, asc: !["folio", "fecha", "unitCost", "total"].includes(campo) },
    );
  }

  const ordenadas = useMemo(() => {
    return [...rows].sort((a, b) => {
      const va = valorDe(a, orden.campo);
      const vb = valorDe(b, orden.campo);
      const cmp =
        typeof va === "number" && typeof vb === "number"
          ? va - vb
          : String(va).localeCompare(String(vb), "es");
      return orden.asc ? cmp : -cmp;
    });
  }, [rows, orden]);

  /** Atajo para no repetir el estado del orden en cada encabezado. */
  const th = (campo: Campo, children: React.ReactNode, alinearDerecha?: boolean) => (
    <Th
      campo={campo}
      orden={orden}
      onOrdenar={ordenarPor}
      alinearDerecha={alinearDerecha}
    >
      {children}
    </Th>
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-neutral-500">
          {cuantasFiltradas} {cuantasFiltradas === 1 ? "renglon" : "renglones"} ·{" "}
          <strong className="font-medium text-neutral-700">{formatMoney(totalFiltrado)}</strong> de
          mercancia bonificada
        </p>
        {recortada && (
          <p className="text-sm text-amber-700">
            Se estan mostrando los primeros {rowLimit}. Acota las fechas para verlos todos.
          </p>
        )}
      </div>

      <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white shadow-sm">
        <table className="w-full text-sm">
          <thead className="border-b border-neutral-200 bg-neutral-50 text-left text-neutral-500">
            <tr>
              {th("folio", "Folio")}
              {th("fecha", "Fecha")}
              {th("producto", "Producto")}
              {th("proveedor", "Proveedor")}
              {th("almacen", "Almacen")}
              {th("cantidad", "Cantidad", true)}
              {th("unitCost", "Precio unitario", true)}
              {th("total", "Valor", true)}
              {th("usuario", "Registro")}
            </tr>
          </thead>
          <tbody>
            {ordenadas.length === 0 && (
              <tr>
                <td colSpan={9} className="px-4 py-6 text-center text-neutral-400">
                  No hay bonificaciones en este periodo.
                </td>
              </tr>
            )}
            {ordenadas.map((row) => (
              <tr
                key={row.id}
                className="border-t border-neutral-100 transition-colors hover:bg-neutral-50"
              >
                <td className="whitespace-nowrap px-4 py-3">
                  <Link
                    href={`/bonificaciones/${row.folio}`}
                    className="text-neutral-700 hover:underline"
                    title={row.invoiceFolio ? `Papel del proveedor: ${row.invoiceFolio}` : undefined}
                  >
                    {row.folioLabel}
                  </Link>
                </td>
                <td className="whitespace-nowrap px-4 py-3 text-neutral-500">{row.fechaLabel}</td>
                <td className="px-4 py-3 text-neutral-700" title={row.comment || undefined}>
                  {row.productName}
                  {row.comment && <span className="ml-1 text-neutral-400">*</span>}
                </td>
                <td className="px-4 py-3 text-neutral-500">{row.supplierName}</td>
                <td className="px-4 py-3 text-neutral-500">{row.almacenName}</td>
                <td className="whitespace-nowrap px-4 py-3 text-right text-neutral-600">
                  {row.cantidadLabel}
                </td>
                <td className="whitespace-nowrap px-4 py-3 text-right text-neutral-500">
                  {row.unitCost === 0 ? (
                    <span className="text-neutral-400" title="No se le asigno valor">
                      sin valor
                    </span>
                  ) : (
                    `${formatMoney(row.unitCost)} / ${row.unitLabel}`
                  )}
                </td>
                <td className="whitespace-nowrap px-4 py-3 text-right">{formatMoney(row.total)}</td>
                <td className="px-4 py-3 text-neutral-500">{row.usuario}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
