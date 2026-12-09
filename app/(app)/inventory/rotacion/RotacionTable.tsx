"use client";

import { useMemo, useState, type ReactNode } from "react";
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
 * pero cambiar de categoria, buscar un producto u ordenar por otra columna no tiene por que
 * pagarlo otra vez. El resumen se recalcula sobre lo filtrado: un total que no corresponde a la
 * tabla que se esta viendo se lee mal por definicion.
 */

const COLORES_DE_ESTADO: Record<EstadoRotacion, string> = {
  correcto: "bg-emerald-50 text-emerald-700 ring-emerald-600/20",
  sobrestock: "bg-amber-50 text-amber-800 ring-amber-600/20",
  riesgo_faltante: "bg-red-50 text-red-700 ring-red-600/20",
  sin_movimiento: "bg-neutral-100 text-neutral-600 ring-neutral-500/20",
  sin_datos: "bg-neutral-100 text-neutral-500 ring-neutral-500/20",
};

/** El orden de los estados en la tabla: primero lo que hay que atender. */
const URGENCIA: Record<EstadoRotacion, number> = {
  riesgo_faltante: 0,
  sobrestock: 1,
  sin_movimiento: 2,
  sin_datos: 3,
  correcto: 4,
};

type Direccion = "asc" | "desc";

type Columna = {
  key: string;
  label: string;
  /** Con que valor se ordena. Null = no se puede calcular, y esos se van siempre al final. */
  orden: (r: RenglonDeRotacion) => number | string | null;
  celda: (r: RenglonDeRotacion) => ReactNode;
  alineado?: "right";
  /** Hacia donde ordena el primer clic. Lo urgente arriba. */
  inicial?: Direccion;
  /** Solo cuando se pide ver merma y traspasos. */
  soloDetalle?: boolean;
};

function cantidad(n: number): string {
  // Cuatro decimales en la base de datos, pero nadie lee "12.0000 KG": se muestran los que
  // hagan falta y ni uno mas.
  return n.toLocaleString("es-MX", { maximumFractionDigits: 2 });
}

function numeroOrGuion(n: number | null, sufijo = "", decimales = 1): string {
  if (n === null) return "—";
  return `${n.toLocaleString("es-MX", { maximumFractionDigits: decimales })}${sufijo}`;
}

const COLUMNAS: Columna[] = [
  {
    key: "articulo",
    label: "Articulo",
    inicial: "asc",
    orden: (r) => r.articuloNombre,
    celda: (r) => (
      <>
        <Link
          href={`/kardex?articuloId=${r.articuloId}`}
          className="font-medium text-neutral-900 hover:underline"
        >
          {r.articuloNombre}
        </Link>
        <div className="text-xs text-neutral-400">
          {r.articuloTipo === "subreceta" ? "Subreceta" : (r.categoryName ?? "Sin categoria")}
        </div>
      </>
    ),
  },
  {
    key: "existencia",
    label: "Existencia",
    alineado: "right",
    orden: (r) => r.existenciaActual,
    celda: (r) => (
      <>
        <span className={r.existenciaNegativa ? "font-medium text-red-600" : ""}>
          {cantidad(r.existenciaActual)}
        </span>{" "}
        <span className="text-xs text-neutral-400">{r.unitLabel}</span>
      </>
    ),
  },
  {
    key: "valor",
    label: "Valor",
    alineado: "right",
    orden: (r) => r.valorExistencia,
    celda: (r) => <span className="text-neutral-600">{formatMoney(r.valorExistencia)}</span>,
  },
  {
    key: "consumo",
    label: "Consumo",
    alineado: "right",
    orden: (r) => r.consumoPeriodo,
    celda: (r) => cantidad(r.consumoPeriodo),
  },
  {
    key: "diario",
    label: "Diario",
    alineado: "right",
    orden: (r) => r.consumoDiario,
    celda: (r) => <span className="text-neutral-600">{cantidad(r.consumoDiario)}</span>,
  },
  {
    key: "merma",
    label: "Merma",
    alineado: "right",
    soloDetalle: true,
    orden: (r) => r.mermaPeriodo,
    celda: (r) => (
      <span className="text-neutral-600">{r.mermaPeriodo > 0 ? cantidad(r.mermaPeriodo) : "—"}</span>
    ),
  },
  {
    key: "compras",
    label: "Compras",
    alineado: "right",
    soloDetalle: true,
    orden: (r) => r.comprasPeriodo,
    celda: (r) => (
      <span className="text-neutral-600">
        {r.comprasPeriodo > 0 ? cantidad(r.comprasPeriodo) : "—"}
      </span>
    ),
  },
  {
    key: "traspasos",
    label: "Traspasos",
    alineado: "right",
    soloDetalle: true,
    orden: (r) => r.traspasosEntrada - r.traspasosSalida,
    celda: (r) => (
      <span className="text-neutral-600">
        {r.traspasosEntrada > 0 || r.traspasosSalida > 0
          ? `+${cantidad(r.traspasosEntrada)} / −${cantidad(r.traspasosSalida)}`
          : "—"}
      </span>
    ),
  },
  {
    key: "promedio",
    label: "Inv. promedio",
    alineado: "right",
    soloDetalle: true,
    orden: (r) => r.inventarioPromedio,
    celda: (r) => (
      <span className="text-neutral-600">
        {cantidad(r.inventarioPromedio)}
        {r.promedioEstimado && (
          <span
            className="ml-1 text-xs text-amber-600"
            title="Sin conteo previo: arrastrado desde el primer movimiento"
          >
            est.
          </span>
        )}
      </span>
    ),
  },
  {
    key: "rotacion",
    label: "Rotacion",
    alineado: "right",
    inicial: "asc",
    orden: (r) => r.rotacion,
    celda: (r) => numeroOrGuion(r.rotacion, "x", 2),
  },
  {
    key: "diasInv",
    label: "Dias inv.",
    alineado: "right",
    inicial: "desc",
    orden: (r) => r.diasInventario,
    celda: (r) => <span className="text-neutral-600">{numeroOrGuion(r.diasInventario)}</span>,
  },
  {
    key: "cobertura",
    label: "Cobertura",
    alineado: "right",
    inicial: "asc",
    orden: (r) => r.coberturaActual,
    celda: (r) => <span className="font-medium">{numeroOrGuion(r.coberturaActual, " d")}</span>,
  },
  {
    key: "objetivo",
    label: "Objetivo",
    alineado: "right",
    orden: (r) => r.diasObjetivo,
    celda: (r) => (
      <DiasEditor
        nivel="producto"
        id={r.articuloId}
        campo="diasObjetivo"
        valor={r.origenDias === "producto" ? r.diasObjetivo : null}
        heredado={r.diasObjetivo}
        origen={r.origenDias}
        deshabilitado={r.articuloTipo === "subreceta"}
      />
    ),
  },
  {
    key: "ideal",
    label: "Ideal",
    alineado: "right",
    orden: (r) => r.existenciaIdeal,
    celda: (r) => <span className="text-neutral-600">{cantidad(r.existenciaIdeal)}</span>,
  },
  {
    key: "sobrestock",
    label: "Sobrestock",
    alineado: "right",
    orden: (r) => r.sobrestock,
    celda: (r) => (r.sobrestock > 0 ? cantidad(r.sobrestock) : "—"),
  },
  {
    key: "dineroDetenido",
    label: "Dinero detenido",
    alineado: "right",
    orden: (r) => r.dineroDetenido,
    celda: (r) =>
      r.dineroDetenido > 0 ? (
        <span className="font-medium text-amber-700">{formatMoney(r.dineroDetenido)}</span>
      ) : (
        "—"
      ),
  },
  {
    key: "compraSugerida",
    label: "Compra sugerida",
    alineado: "right",
    orden: (r) => r.compraSugerida,
    celda: (r) =>
      r.compraSugerida > 0 ? (
        <>
          <span className="font-medium">{cantidad(r.compraSugerida)}</span>
          {r.enTransito > 0 && (
            <div className="text-xs text-neutral-400">{cantidad(r.enTransito)} en camino</div>
          )}
        </>
      ) : (
        "—"
      ),
  },
  {
    key: "estado",
    label: "Estado",
    inicial: "asc",
    orden: (r) => URGENCIA[r.estado],
    celda: (r) => (
      <span
        className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${COLORES_DE_ESTADO[r.estado]}`}
      >
        {ETIQUETAS_DE_ESTADO[r.estado]}
      </span>
    ),
  },
];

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
  const [detalle, setDetalle] = useState(false);
  const [orden, setOrden] = useState<{ key: string; dir: Direccion }>({
    key: "dineroDetenido",
    dir: "desc",
  });

  const columnas = useMemo(() => COLUMNAS.filter((c) => detalle || !c.soloDetalle), [detalle]);

  function ordenarPor(c: Columna) {
    setOrden((previo) =>
      previo.key === c.key
        ? { key: c.key, dir: previo.dir === "asc" ? "desc" : "asc" }
        : { key: c.key, dir: c.inicial ?? "desc" },
    );
  }

  const filtrados = useMemo(() => {
    const texto = busqueda.trim().toLowerCase();
    const lista = renglones.filter((r) => {
      if (categoria && r.categoryId !== categoria) return false;
      if (tipo && r.articuloTipo !== tipo) return false;
      if (estado && r.estado !== estado) return false;
      if (texto && !r.articuloNombre.toLowerCase().includes(texto)) return false;
      return true;
    });

    const columna = COLUMNAS.find((c) => c.key === orden.key) ?? COLUMNAS[0];
    const signo = orden.dir === "asc" ? 1 : -1;

    return [...lista].sort((a, b) => {
      const va = columna.orden(a);
      const vb = columna.orden(b);
      // Lo que no se puede calcular se va al final en las DOS direcciones. "No se sabe" no es
      // ni lo mayor ni lo menor, y colarlo arriba taparia justo lo que se vino a ver.
      if (va === null && vb === null) return a.articuloNombre.localeCompare(b.articuloNombre, "es");
      if (va === null) return 1;
      if (vb === null) return -1;
      if (typeof va === "string" || typeof vb === "string") {
        return signo * String(va).localeCompare(String(vb), "es");
      }
      // Empate resuelto por nombre: sin esto el orden baila entre recargas y se siente roto.
      return signo * (va - vb) || a.articuloNombre.localeCompare(b.articuloNombre, "es");
    });
  }, [renglones, busqueda, categoria, tipo, estado, orden]);

  const resumen = useMemo(() => resumirRotacion(filtrados), [filtrados]);

  const selectClass = "rounded-md border border-neutral-200 px-3 py-2 text-sm text-neutral-900";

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
              {columnas.map((c) => {
                const activa = orden.key === c.key;
                return (
                  <th
                    key={c.key}
                    aria-sort={activa ? (orden.dir === "asc" ? "ascending" : "descending") : "none"}
                    className={`px-3 py-3 text-[11px] font-semibold uppercase tracking-[0.08em] ${
                      c.alineado === "right" ? "text-right" : ""
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => ordenarPor(c)}
                      title={`Ordenar por ${c.label.toLowerCase()}`}
                      className={`inline-flex items-center gap-1 uppercase tracking-[0.08em] transition-colors hover:text-neutral-900 ${
                        activa ? "text-neutral-900" : ""
                      }`}
                    >
                      {c.key === "consumo" ? `Consumo ${dias} dias` : c.label}
                      <span
                        aria-hidden="true"
                        className={activa ? "text-neutral-900" : "text-neutral-300"}
                      >
                        {activa ? (orden.dir === "asc" ? "▲" : "▼") : "▾"}
                      </span>
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {filtrados.length === 0 && (
              <tr>
                <td colSpan={columnas.length} className="px-4 py-8 text-center text-neutral-400">
                  Ningun articulo con esos filtros.
                </td>
              </tr>
            )}
            {filtrados.map((r) => (
              <tr
                key={`${r.articuloTipo}:${r.articuloId}`}
                className="border-t border-neutral-100 transition-colors hover:bg-neutral-50"
              >
                {columnas.map((c) => (
                  <td
                    key={c.key}
                    className={`px-3 py-2 ${c.alineado === "right" ? "text-right tabular-nums" : ""}`}
                  >
                    {c.celda(r)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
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
