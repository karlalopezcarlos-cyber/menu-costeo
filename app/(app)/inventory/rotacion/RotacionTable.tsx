"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { formatMoney } from "@/lib/format";
import {
  ETIQUETAS_DE_ESTADO,
  resumirRotacion,
  type EstadoRotacion,
  type RenglonDeRotacion,
} from "@/lib/rotacion-types";
import DiasEditor from "./DiasEditor";

/**
 * La tabla filtra, ordena y resume del lado del cliente.
 *
 * El periodo si vuelve al servidor -recorrer todos los movimientos cuesta un par de segundos-,
 * pero cambiar de categoria o buscar un producto no tiene por que pagarlo otra vez. El resumen
 * se recalcula sobre lo filtrado: un total que no corresponde a la tabla que se esta viendo se
 * lee mal por definicion.
 */

const COLORES_DE_ESTADO: Record<EstadoRotacion, string> = {
  correcto: "bg-emerald-50 text-emerald-700 ring-emerald-600/20",
  sobrestock: "bg-amber-50 text-amber-800 ring-amber-600/20",
  riesgo_faltante: "bg-red-50 text-red-700 ring-red-600/20",
  sin_movimiento: "bg-neutral-100 text-neutral-600 ring-neutral-500/20",
  sin_datos: "bg-neutral-100 text-neutral-500 ring-neutral-500/20",
};

type Orden =
  | "dineroDetenido"
  | "cobertura"
  | "rotacion"
  | "compraSugerida"
  | "valorExistencia"
  | "nombre";

function cantidad(n: number): string {
  // Cuatro decimales en la base de datos, pero nadie lee "12.0000 KG": se muestran los que
  // hagan falta y ni uno mas.
  return n.toLocaleString("es-MX", { maximumFractionDigits: 2 });
}

function numeroOrGuion(n: number | null, sufijo = "", decimales = 1): string {
  if (n === null) return "—";
  return `${n.toLocaleString("es-MX", { maximumFractionDigits: decimales })}${sufijo}`;
}

export default function RotacionTable({
  renglones,
  categorias,
  dias,
}: {
  renglones: RenglonDeRotacion[];
  categorias: { id: string; name: string }[];
  dias: number;
}) {
  const [busqueda, setBusqueda] = useState("");
  const [categoria, setCategoria] = useState("");
  const [tipo, setTipo] = useState<"" | "producto" | "subreceta">("");
  const [estado, setEstado] = useState<"" | EstadoRotacion>("");
  const [orden, setOrden] = useState<Orden>("dineroDetenido");
  const [detalle, setDetalle] = useState(false);

  const filtrados = useMemo(() => {
    const texto = busqueda.trim().toLowerCase();
    const lista = renglones.filter((r) => {
      if (categoria && r.categoryId !== categoria) return false;
      if (tipo && r.articuloTipo !== tipo) return false;
      if (estado && r.estado !== estado) return false;
      if (texto && !r.articuloNombre.toLowerCase().includes(texto)) return false;
      return true;
    });

    // Los null se van al final en cualquier orden: "no se puede calcular" no es ni lo mayor ni
    // lo menor, y colarlo arriba taparia justo lo que se vino a ver.
    const alFinal = (n: number | null) => (n === null ? Number.NEGATIVE_INFINITY : n);
    return [...lista].sort((a, b) => {
      switch (orden) {
        case "cobertura":
          return alFinal(a.coberturaActual) - alFinal(b.coberturaActual);
        case "rotacion":
          return alFinal(a.rotacion) - alFinal(b.rotacion);
        case "compraSugerida":
          return b.compraSugerida - a.compraSugerida;
        case "valorExistencia":
          return b.valorExistencia - a.valorExistencia;
        case "nombre":
          return a.articuloNombre.localeCompare(b.articuloNombre, "es");
        case "dineroDetenido":
        default:
          return b.dineroDetenido - a.dineroDetenido;
      }
    });
  }, [renglones, busqueda, categoria, tipo, estado, orden]);

  const resumen = useMemo(() => resumirRotacion(filtrados), [filtrados]);

  const selectClass =
    "rounded-md border border-neutral-200 px-3 py-2 text-sm text-neutral-900";

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Tarjeta titulo="Valor en existencia" valor={formatMoney(resumen.valorExistencia)} />
        <Tarjeta
          titulo="Dinero detenido"
          valor={formatMoney(resumen.dineroDetenido)}
          nota={`${resumen.sobrestock} con sobrestock`}
          alerta={resumen.dineroDetenido > 0}
        />
        <Tarjeta
          titulo="Dias de inventario"
          valor={resumen.diasInventarioPromedio === null ? "—" : `${resumen.diasInventarioPromedio}`}
          nota="promedio pesado por valor"
        />
        <Tarjeta
          titulo="Riesgo de faltante"
          valor={`${resumen.riesgoFaltante}`}
          nota={`${resumen.sinMovimiento} sin movimiento`}
          alerta={resumen.riesgoFaltante > 0}
        />
      </div>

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
        <select
          value={estado}
          onChange={(e) => setEstado(e.target.value as typeof estado)}
          className={selectClass}
        >
          <option value="">Cualquier estado</option>
          {(Object.keys(ETIQUETAS_DE_ESTADO) as EstadoRotacion[]).map((e) => (
            <option key={e} value={e}>
              {ETIQUETAS_DE_ESTADO[e]}
            </option>
          ))}
        </select>
        <select value={orden} onChange={(e) => setOrden(e.target.value as Orden)} className={selectClass}>
          <option value="dineroDetenido">Mas dinero detenido</option>
          <option value="cobertura">Menos cobertura</option>
          <option value="rotacion">Menos rotacion</option>
          <option value="compraSugerida">Mas compra sugerida</option>
          <option value="valorExistencia">Mas valor en existencia</option>
          <option value="nombre">Nombre</option>
        </select>
        <label className="flex items-center gap-2 text-sm text-neutral-600">
          <input
            type="checkbox"
            checked={detalle}
            onChange={(e) => setDetalle(e.target.checked)}
            className="rounded border-neutral-300"
          />
          Ver merma y traspasos
        </label>
        <span className="text-sm text-neutral-500">
          {filtrados.length} de {renglones.length}
        </span>
      </div>

      <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white shadow-sm">
        <table className="w-full min-w-[1100px] text-sm">
          <thead className="border-b border-neutral-200 bg-neutral-50 text-left text-neutral-500">
            <tr>
              <Th>Articulo</Th>
              <Th alineado="right">Existencia</Th>
              <Th alineado="right">Valor</Th>
              <Th alineado="right">Consumo {dias} dias</Th>
              <Th alineado="right">Diario</Th>
              {detalle && <Th alineado="right">Merma</Th>}
              {detalle && <Th alineado="right">Compras</Th>}
              {detalle && <Th alineado="right">Traspasos</Th>}
              {detalle && <Th alineado="right">Inv. promedio</Th>}
              <Th alineado="right">Rotacion</Th>
              <Th alineado="right">Dias inv.</Th>
              <Th alineado="right">Cobertura</Th>
              <Th alineado="right">Objetivo</Th>
              <Th alineado="right">Ideal</Th>
              <Th alineado="right">Sobrestock</Th>
              <Th alineado="right">Dinero detenido</Th>
              <Th alineado="right">Compra sugerida</Th>
              <Th>Estado</Th>
            </tr>
          </thead>
          <tbody>
            {filtrados.length === 0 && (
              <tr>
                <td colSpan={detalle ? 18 : 14} className="px-4 py-8 text-center text-neutral-400">
                  Ningun articulo con esos filtros.
                </td>
              </tr>
            )}
            {filtrados.map((r) => (
              <tr
                key={`${r.articuloTipo}:${r.articuloId}`}
                className="border-t border-neutral-100 transition-colors hover:bg-neutral-50"
              >
                <td className="px-3 py-2">
                  <Link
                    href={`/kardex?articuloId=${r.articuloId}`}
                    className="font-medium text-neutral-900 hover:underline"
                  >
                    {r.articuloNombre}
                  </Link>
                  <div className="text-xs text-neutral-400">
                    {r.articuloTipo === "subreceta" ? "Subreceta" : (r.categoryName ?? "Sin categoria")}
                  </div>
                </td>
                <td className="px-3 py-2 text-right tabular-nums">
                  <span className={r.existenciaNegativa ? "font-medium text-red-600" : ""}>
                    {cantidad(r.existenciaActual)}
                  </span>{" "}
                  <span className="text-xs text-neutral-400">{r.unitLabel}</span>
                </td>
                <td className="px-3 py-2 text-right tabular-nums text-neutral-600">
                  {formatMoney(r.valorExistencia)}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">{cantidad(r.consumoPeriodo)}</td>
                <td className="px-3 py-2 text-right tabular-nums text-neutral-600">
                  {cantidad(r.consumoDiario)}
                </td>
                {detalle && (
                  <td className="px-3 py-2 text-right tabular-nums text-neutral-600">
                    {r.mermaPeriodo > 0 ? cantidad(r.mermaPeriodo) : "—"}
                  </td>
                )}
                {detalle && (
                  <td className="px-3 py-2 text-right tabular-nums text-neutral-600">
                    {r.comprasPeriodo > 0 ? cantidad(r.comprasPeriodo) : "—"}
                  </td>
                )}
                {detalle && (
                  <td className="px-3 py-2 text-right tabular-nums text-neutral-600">
                    {r.traspasosEntrada > 0 || r.traspasosSalida > 0
                      ? `+${cantidad(r.traspasosEntrada)} / −${cantidad(r.traspasosSalida)}`
                      : "—"}
                  </td>
                )}
                {detalle && (
                  <td className="px-3 py-2 text-right tabular-nums text-neutral-600">
                    {cantidad(r.inventarioPromedio)}
                    {r.promedioEstimado && (
                      <span title="Sin conteo previo: arrastrado desde el primer movimiento">
                        {" "}
                        <span className="text-xs text-amber-600">est.</span>
                      </span>
                    )}
                  </td>
                )}
                <td className="px-3 py-2 text-right tabular-nums">{numeroOrGuion(r.rotacion, "x", 2)}</td>
                <td className="px-3 py-2 text-right tabular-nums text-neutral-600">
                  {numeroOrGuion(r.diasInventario)}
                </td>
                <td className="px-3 py-2 text-right tabular-nums font-medium">
                  {numeroOrGuion(r.coberturaActual, " d")}
                </td>
                <td className="px-3 py-2 text-right">
                  <DiasEditor
                    nivel="producto"
                    id={r.articuloId}
                    campo="diasObjetivo"
                    valor={r.origenDias === "producto" ? r.diasObjetivo : null}
                    heredado={r.diasObjetivo}
                    origen={r.origenDias}
                    deshabilitado={r.articuloTipo === "subreceta"}
                  />
                </td>
                <td className="px-3 py-2 text-right tabular-nums text-neutral-600">
                  {cantidad(r.existenciaIdeal)}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {r.sobrestock > 0 ? cantidad(r.sobrestock) : "—"}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {r.dineroDetenido > 0 ? (
                    <span className="font-medium text-amber-700">{formatMoney(r.dineroDetenido)}</span>
                  ) : (
                    "—"
                  )}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {r.compraSugerida > 0 ? (
                    <>
                      <span className="font-medium">{cantidad(r.compraSugerida)}</span>
                      {r.enTransito > 0 && (
                        <div className="text-xs text-neutral-400">{cantidad(r.enTransito)} en camino</div>
                      )}
                    </>
                  ) : (
                    "—"
                  )}
                </td>
                <td className="px-3 py-2">
                  <span
                    className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${COLORES_DE_ESTADO[r.estado]}`}
                  >
                    {ETIQUETAS_DE_ESTADO[r.estado]}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Th({ children, alineado }: { children: React.ReactNode; alineado?: "right" }) {
  return (
    <th
      className={`px-3 py-3 text-[11px] font-semibold uppercase tracking-[0.08em] ${
        alineado === "right" ? "text-right" : ""
      }`}
    >
      {children}
    </th>
  );
}

function Tarjeta({
  titulo,
  valor,
  nota,
  alerta,
}: {
  titulo: string;
  valor: string;
  nota?: string;
  alerta?: boolean;
}) {
  return (
    <div className="rounded-xl border border-neutral-200 bg-white p-4 shadow-sm">
      <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-500">
        {titulo}
      </div>
      <div className={`mt-1 text-xl font-semibold ${alerta ? "text-amber-700" : "text-neutral-900"}`}>
        {valor}
      </div>
      {nota && <div className="mt-0.5 text-xs text-neutral-400">{nota}</div>}
    </div>
  );
}
