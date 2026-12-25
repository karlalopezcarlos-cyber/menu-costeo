"use client";

import { Fragment, useMemo, useState } from "react";
import { formatMoney } from "@/lib/format";
import type { PlatilloVendido } from "@/lib/ventas/que-se-vendio";

/**
 * Que se vendio, consolidado y abierto en ingredientes.
 *
 * Filtra en el navegador y no por URL: con el periodo ya elegido son unos cientos de renglones,
 * y escribir tres letras no deberia costar un viaje al servidor.
 *
 * Dos lecturas de lo mismo: por platillo (que salio) y por ingrediente (que se gasto). La
 * segunda suma lo mismo que la primera desde el otro lado, y es la que contesta "¿cuanta alita
 * se fue esta quincena?" sin tener que abrir platillo por platillo.
 */

type Orden = "dinero" | "cantidad" | "costo" | "margen" | "nombre";
type Vista = "platillo" | "ingrediente";

function cantidad(n: number): string {
  return n.toLocaleString("es-MX", { maximumFractionDigits: 2 });
}

export default function QueSeVendioTable({
  platillos,
  categorias,
}: {
  platillos: PlatilloVendido[];
  categorias: string[];
}) {
  const [busqueda, setBusqueda] = useState("");
  const [categoria, setCategoria] = useState("");
  const [orden, setOrden] = useState<Orden>("dinero");
  const [vista, setVista] = useState<Vista>("platillo");
  const [soloSinReceta, setSoloSinReceta] = useState(false);
  const [abierto, setAbierto] = useState<Set<string>>(new Set());

  const filtrados = useMemo(() => {
    const texto = busqueda.trim().toLowerCase();
    const lista = platillos.filter((p) => {
      if (categoria && p.categoria !== categoria) return false;
      if (soloSinReceta && !p.sinReceta) return false;
      if (!texto) return true;
      // Se busca tambien en los ingredientes: "¿en que platillos se me fue la alita?"
      return (
        p.nombre.toLowerCase().includes(texto) ||
        p.ingredientes.some((i) => i.nombre.toLowerCase().includes(texto))
      );
    });
    return [...lista].sort((a, b) => {
      const porNombre = a.nombre.localeCompare(b.nombre, "es");
      switch (orden) {
        case "cantidad":
          return b.cantidad - a.cantidad || porNombre;
        case "costo":
          return b.costo - a.costo || porNombre;
        case "margen":
          return b.margen - a.margen || porNombre;
        case "nombre":
          return porNombre;
        default:
          return b.dinero - a.dinero || porNombre;
      }
    });
  }, [platillos, busqueda, categoria, orden, soloSinReceta]);

  // La misma venta, sumada por ingrediente en vez de por platillo.
  const porIngrediente = useMemo(() => {
    const mapa = new Map<
      string,
      { nombre: string; unidad: string; tipo: string; cantidad: number; costo: number; platillos: number }
    >();
    for (const p of filtrados) {
      for (const i of p.ingredientes) {
        const clave = `${i.tipo}:${i.id}`;
        const previo = mapa.get(clave) ?? {
          nombre: i.nombre,
          unidad: i.unidad,
          tipo: i.tipo,
          cantidad: 0,
          costo: 0,
          platillos: 0,
        };
        previo.cantidad += i.cantidad;
        previo.costo += i.costo;
        previo.platillos += 1;
        mapa.set(clave, previo);
      }
    }
    return [...mapa.values()].sort((a, b) => b.costo - a.costo || a.nombre.localeCompare(b.nombre, "es"));
  }, [filtrados]);

  const total = useMemo(
    () => ({
      dinero: filtrados.reduce((s, p) => s + p.dinero, 0),
      costo: filtrados.reduce((s, p) => s + p.costo, 0),
      piezas: filtrados.reduce((s, p) => s + p.cantidad, 0),
      sinReceta: filtrados.filter((p) => p.sinReceta).length,
    }),
    [filtrados],
  );

  function alternar(id: string) {
    setAbierto((previo) => {
      const copia = new Set(previo);
      if (copia.has(id)) copia.delete(id);
      else copia.add(id);
      return copia;
    });
  }

  const selectClass = "rounded-md border border-neutral-200 px-3 py-2 text-sm text-neutral-900";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <input
          type="search"
          value={busqueda}
          onChange={(e) => setBusqueda(e.target.value)}
          placeholder="Buscar platillo o ingrediente..."
          className="min-w-56 flex-1 rounded-md border border-neutral-200 px-3 py-2 text-sm"
        />
        <select value={categoria} onChange={(e) => setCategoria(e.target.value)} className={selectClass}>
          <option value="">Todas las categorias</option>
          {categorias.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <select
          value={orden}
          onChange={(e) => setOrden(e.target.value as Orden)}
          className={selectClass}
        >
          <option value="dinero">El que mas vendio</option>
          <option value="cantidad">El que mas piezas saco</option>
          <option value="costo">El que mas costo</option>
          <option value="margen">El que mas dejo</option>
          <option value="nombre">Por nombre</option>
        </select>
        <div className="flex overflow-hidden rounded-md border border-neutral-200">
          {(["platillo", "ingrediente"] as const).map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => setVista(v)}
              className={`px-3 py-2 text-sm font-medium transition-colors ${
                vista === v ? "bg-neutral-900 text-white" : "bg-white text-neutral-600 hover:bg-neutral-50"
              }`}
            >
              {v === "platillo" ? "Por platillo" : "Por ingrediente"}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-2 text-sm text-neutral-600">
          <input
            type="checkbox"
            checked={soloSinReceta}
            onChange={(e) => setSoloSinReceta(e.target.checked)}
            className="rounded border-neutral-300"
          />
          Solo los que no tienen receta
        </label>
      </div>

      <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-neutral-500">
        <span>
          {filtrados.length} platillos · {cantidad(total.piezas)} piezas
        </span>
        <span>
          Venta <strong className="text-neutral-800">{formatMoney(total.dinero)}</strong>
        </span>
        <span>
          Costo <strong className="text-neutral-800">{formatMoney(total.costo)}</strong>
          {total.dinero > 0 && ` (${((total.costo / total.dinero) * 100).toFixed(1)}%)`}
        </span>
        {total.sinReceta > 0 && (
          <span className="text-amber-700">{total.sinReceta} sin receta: su costo va en cero</span>
        )}
      </div>

      {vista === "platillo" ? (
        <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-sm">
          <table className="w-full text-sm">
            <thead className="border-b border-neutral-200 bg-neutral-50 text-left text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-500">
              <tr>
                <th className="px-4 py-3">Platillo</th>
                <th className="px-4 py-3 text-right">Piezas</th>
                <th className="px-4 py-3 text-right">Venta</th>
                <th className="px-4 py-3 text-right">Costo</th>
                <th className="px-4 py-3 text-right">Deja</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {filtrados.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-neutral-500">
                    Nada que coincida.
                  </td>
                </tr>
              )}
              {filtrados.map((p) => {
                const abierta = abierto.has(p.recipeId);
                return (
                  <Fragment key={p.recipeId}>
                    <tr
                      onClick={() => p.ingredientes.length > 0 && alternar(p.recipeId)}
                      className={p.ingredientes.length > 0 ? "cursor-pointer hover:bg-neutral-50" : ""}
                      title={p.ingredientes.length > 0 ? "Ver en que se va" : undefined}
                    >
                      <td className="px-4 py-2">
                        <span className="font-medium text-neutral-900">{p.nombre}</span>
                        {p.ingredientes.length > 0 && (
                          <span className="ml-1.5 text-xs text-neutral-400">
                            {abierta ? "▾" : "▸"} {p.ingredientes.length}
                          </span>
                        )}
                        {p.sinReceta && (
                          <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                            sin receta
                          </span>
                        )}
                        <span className="block text-xs text-neutral-400">
                          {p.categoria ?? "Sin categoria"} · {formatMoney(p.precioPromedio)} c/u
                        </span>
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums font-medium">{cantidad(p.cantidad)}</td>
                      <td className="px-4 py-2 text-right tabular-nums font-medium">{formatMoney(p.dinero)}</td>
                      <td className="px-4 py-2 text-right tabular-nums text-neutral-600">
                        {p.sinReceta ? (
                          <span className="text-neutral-300">—</span>
                        ) : (
                          <>
                            {formatMoney(p.costo)}
                            {p.costoPct !== null && (
                              <span className="ml-1 text-xs text-neutral-400">
                                {p.costoPct.toFixed(0)}%
                              </span>
                            )}
                          </>
                        )}
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums">
                        <span className={p.margen < 0 ? "font-medium text-red-600" : "font-medium"}>
                          {formatMoney(p.margen)}
                        </span>
                      </td>
                    </tr>
                    {abierta &&
                      p.ingredientes.map((i) => (
                        <tr key={`${p.recipeId}-${i.tipo}-${i.id}`} className="bg-neutral-50/60">
                          <td className="py-1.5 pl-10 pr-4 text-neutral-600">
                            {i.nombre}
                            {i.tipo === "subreceta" && (
                              <span className="ml-1.5 text-[11px] text-neutral-400">subreceta</span>
                            )}
                          </td>
                          <td className="px-4 py-1.5 text-right tabular-nums text-neutral-600">
                            {cantidad(i.cantidad)} <span className="text-xs text-neutral-400">{i.unidad}</span>
                          </td>
                          <td />
                          <td className="px-4 py-1.5 text-right tabular-nums text-neutral-600">
                            {formatMoney(i.costo)}
                          </td>
                          <td />
                        </tr>
                      ))}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-sm">
          <table className="w-full text-sm">
            <thead className="border-b border-neutral-200 bg-neutral-50 text-left text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-500">
              <tr>
                <th className="px-4 py-3">Ingrediente</th>
                <th className="px-4 py-3 text-right">Salio</th>
                <th className="px-4 py-3 text-right">Costo</th>
                <th className="px-4 py-3 text-right">En cuantos platillos</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {porIngrediente.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-neutral-500">
                    Nada que coincida. Los platillos sin receta no aportan ingredientes.
                  </td>
                </tr>
              )}
              {porIngrediente.map((i) => (
                <tr key={`${i.tipo}-${i.nombre}`} className="hover:bg-neutral-50">
                  <td className="px-4 py-2">
                    <span className="font-medium text-neutral-900">{i.nombre}</span>
                    {i.tipo === "subreceta" && (
                      <span className="ml-1.5 text-[11px] text-neutral-400">subreceta</span>
                    )}
                  </td>
                  <td className="px-4 py-2 text-right tabular-nums font-medium">
                    {cantidad(i.cantidad)} <span className="text-xs text-neutral-400">{i.unidad}</span>
                  </td>
                  <td className="px-4 py-2 text-right tabular-nums">{formatMoney(i.costo)}</td>
                  <td className="px-4 py-2 text-right tabular-nums text-neutral-500">{i.platillos}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
