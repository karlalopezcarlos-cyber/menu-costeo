"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { formatMoney } from "@/lib/format";
import type { CorteRow } from "@/lib/kardex-types";

/**
 * La tabla de existencias: filtra, ordena y suma del lado del cliente.
 *
 * Reconstruir el saldo cuesta un par de segundos, asi que eso vive en el servidor; buscar un
 * producto o cambiar de categoria no tiene por que pagarlo otra vez. El total se recalcula
 * sobre lo filtrado: un total que no corresponde a la tabla que se esta viendo se lee mal por
 * definicion.
 */

export type FilaDeExistencia = CorteRow & {
  categoryId: string | null;
  categoryName: string | null;
  /** Consumido por lo que lleva vendido hoy el punto de venta y todavia no es venta cargada. */
  salioHoy: number;
  /** saldo - salioHoy: con lo que se cuenta en este momento. */
  quedaAhorita: number;
};

type Orden = { key: "nombre" | "saldo" | "valor" | "categoria" | "queda"; dir: "asc" | "desc" };

function cantidad(n: number): string {
  return n.toLocaleString("es-MX", { maximumFractionDigits: 2 });
}

export default function ExistenciasTable({
  filas,
  categorias,
  hayVentaDeHoy = false,
}: {
  filas: FilaDeExistencia[];
  categorias: { id: string; name: string }[];
  /** Hay una bajada provisional de hoy: se enseñan las columnas del dia corriendo. */
  hayVentaDeHoy?: boolean;
}) {
  const [busqueda, setBusqueda] = useState("");
  const [categoria, setCategoria] = useState("");
  const [tipo, setTipo] = useState<"" | "producto" | "subreceta">("");
  const [conSaldo, setConSaldo] = useState(false);
  const [orden, setOrden] = useState<Orden>({ key: "nombre", dir: "asc" });

  const filtradas = useMemo(() => {
    const texto = busqueda.trim().toLowerCase();
    const lista = filas.filter((f) => {
      if (categoria && f.categoryId !== categoria) return false;
      if (tipo && f.articuloTipo !== tipo) return false;
      if (conSaldo && f.saldo === 0) return false;
      if (texto && !f.articuloNombre.toLowerCase().includes(texto)) return false;
      return true;
    });
    const signo = orden.dir === "asc" ? 1 : -1;
    return [...lista].sort((a, b) => {
      const porNombre = a.articuloNombre.localeCompare(b.articuloNombre, "es");
      switch (orden.key) {
        case "saldo":
          return signo * (a.saldo - b.saldo) || porNombre;
        case "queda":
          return signo * (a.quedaAhorita - b.quedaAhorita) || porNombre;
        case "valor":
          return signo * (a.valor - b.valor) || porNombre;
        case "categoria":
          return (
            signo * (a.categoryName ?? "").localeCompare(b.categoryName ?? "", "es") || porNombre
          );
        default:
          return signo * porNombre;
      }
    });
  }, [filas, busqueda, categoria, tipo, conSaldo, orden]);

  const total = useMemo(
    () => ({
      articulos: filtradas.length,
      enCero: filtradas.filter((f) => f.saldo === 0).length,
      negativos: filtradas.filter((f) => (hayVentaDeHoy ? f.quedaAhorita : f.saldo) < 0).length,
      valor: filtradas.reduce((s, f) => s + f.valor, 0),
    }),
    [filtradas, hayVentaDeHoy],
  );

  function ordenarPor(key: Orden["key"], inicial: Orden["dir"]) {
    setOrden((p) => (p.key === key ? { key, dir: p.dir === "asc" ? "desc" : "asc" } : { key, dir: inicial }));
  }

  const columnas: { key: Orden["key"]; label: string; alineado?: "right"; inicial: Orden["dir"] }[] = [
    { key: "nombre", label: "Articulo", inicial: "asc" },
    { key: "categoria", label: "Categoria", inicial: "asc" },
    { key: "saldo", label: "Existencia", alineado: "right", inicial: "desc" },
    ...(hayVentaDeHoy
      ? ([
          { key: "queda", label: "Queda ahorita", alineado: "right", inicial: "asc" },
        ] as const)
      : []),
    { key: "valor", label: "Valor", alineado: "right", inicial: "desc" },
  ];

  const selectClass = "rounded-md border border-neutral-200 px-3 py-2 text-sm text-neutral-900";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <input
          type="search"
          value={busqueda}
          onChange={(e) => setBusqueda(e.target.value)}
          placeholder="Buscar articulo"
          className="w-56 rounded-md border border-neutral-200 px-3 py-2 text-sm"
        />
        <select value={categoria} onChange={(e) => setCategoria(e.target.value)} className={selectClass}>
          <option value="">Todas las categorias</option>
          {categorias.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <select
          value={tipo}
          onChange={(e) => setTipo(e.target.value as typeof tipo)}
          className={selectClass}
        >
          <option value="">Productos y subrecetas</option>
          <option value="producto">Solo productos</option>
          <option value="subreceta">Solo subrecetas</option>
        </select>
        <label className="flex items-center gap-2 text-sm text-neutral-600">
          <input
            type="checkbox"
            checked={conSaldo}
            onChange={(e) => setConSaldo(e.target.checked)}
            className="rounded border-neutral-300"
          />
          Ocultar los que estan en cero
        </label>
        <span className="text-sm text-neutral-500">
          {total.articulos} articulos · {formatMoney(total.valor)}
          {total.enCero > 0 && ` · ${total.enCero} en cero`}
          {total.negativos > 0 && (
            <span className="text-red-600"> · {total.negativos} en negativo</span>
          )}
        </span>
      </div>

      <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-sm">
        <table className="w-full text-sm">
          <thead className="border-b border-neutral-200 bg-neutral-50 text-left text-neutral-500">
            <tr>
              {columnas.map((c) => {
                const activa = orden.key === c.key;
                return (
                  <th
                    key={c.key}
                    aria-sort={activa ? (orden.dir === "asc" ? "ascending" : "descending") : "none"}
                    className={`px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em] ${
                      c.alineado === "right" ? "text-right" : ""
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => ordenarPor(c.key, c.inicial)}
                      title={`Ordenar por ${c.label.toLowerCase()}`}
                      className={`inline-flex items-center gap-1 uppercase tracking-[0.08em] transition-colors hover:text-neutral-900 ${
                        activa ? "text-neutral-900" : ""
                      }`}
                    >
                      {c.label}
                      <span aria-hidden="true" className={activa ? "" : "text-neutral-300"}>
                        {activa ? (orden.dir === "asc" ? "▲" : "▼") : "▾"}
                      </span>
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {filtradas.length === 0 && (
              <tr>
                <td colSpan={4} className="px-4 py-8 text-center text-neutral-400">
                  Ningun articulo con esos filtros.
                </td>
              </tr>
            )}
            {filtradas.map((f) => (
              <tr
                key={`${f.articuloTipo}:${f.articuloId}`}
                className="border-t border-neutral-100 transition-colors hover:bg-neutral-50"
              >
                <td className="px-4 py-2">
                  <Link
                    href={`/kardex?articuloId=${f.articuloId}`}
                    className="font-medium text-neutral-900 hover:underline"
                    title="Ver sus movimientos en el kardex"
                  >
                    {f.articuloNombre}
                  </Link>
                </td>
                <td className="px-4 py-2 text-neutral-500">
                  {f.articuloTipo === "subreceta" ? "Subreceta" : (f.categoryName ?? "Sin categoria")}
                </td>
                <td className="px-4 py-2 text-right tabular-nums">
                  <span
                    className={
                      f.saldo < 0
                        ? "font-medium text-red-600"
                        : f.saldo === 0
                          ? "text-neutral-400"
                          : "font-medium"
                    }
                  >
                    {cantidad(f.saldo)}
                  </span>{" "}
                  <span className="text-xs text-neutral-400">{f.unitLabel}</span>
                </td>
                {hayVentaDeHoy && (
                  <td className="px-4 py-2 text-right tabular-nums">
                    {f.salioHoy === 0 ? (
                      <span className="text-neutral-300">—</span>
                    ) : (
                      <>
                        <span
                          className={
                            f.quedaAhorita < 0 ? "font-medium text-red-600" : "font-medium"
                          }
                          title={`Salieron ${cantidad(f.salioHoy)} ${f.unitLabel} con lo vendido hoy`}
                        >
                          {cantidad(f.quedaAhorita)}
                        </span>{" "}
                        <span className="text-xs text-neutral-400">
                          −{cantidad(f.salioHoy)}
                        </span>
                      </>
                    )}
                  </td>
                )}
                <td className="px-4 py-2 text-right tabular-nums text-neutral-600">
                  {f.saldo === 0 ? "—" : formatMoney(f.valor)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
