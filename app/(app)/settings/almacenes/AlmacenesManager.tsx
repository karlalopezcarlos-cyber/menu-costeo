"use client";

import { useActionState, useState, useTransition } from "react";
import {
  crearAlmacen,
  renombrarAlmacen,
  cambiarSucursal,
  ponerAlmacenPorOmision,
  archivarAlmacen,
} from "./actions";

export type SucursalRow = { id: string; name: string; defaultWarehouseId: string | null };
export type AlmacenRow = { id: string; name: string; archivado: boolean; sucursalIds: string[] };

/**
 * Una matriz: almacenes en los renglones, sucursales en las columnas. La pregunta real al
 * configurar esto no es "que almacenes hay" sino "quien tiene cual", y esa se contesta de un
 * vistazo en una cuadricula y no en una lista donde hay que abrir cada almacen para saberlo.
 */
export default function AlmacenesManager({
  almacenes,
  sucursales,
}: {
  almacenes: AlmacenRow[];
  sucursales: SucursalRow[];
}) {
  const [estado, crear, creando] = useActionState(crearAlmacen, undefined);
  const [pendiente, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [editando, setEditando] = useState<string | null>(null);

  const [verArchivados, setVerArchivados] = useState(false);
  const visibles = almacenes.filter((a) => verArchivados || !a.archivado);
  const archivados = almacenes.filter((a) => a.archivado).length;

  function correr(accion: () => Promise<{ error?: string }>) {
    setError(null);
    startTransition(async () => {
      const r = await accion();
      if (r.error) setError(r.error);
    });
  }

  return (
    <div className="space-y-5">
      <form action={crear} className="flex flex-wrap items-center gap-3">
        <input
          name="name"
          placeholder="Nombre del almacen (Barra, Cocina, Bodega)"
          required
          maxLength={60}
          className="w-80 rounded-md border border-neutral-200 px-3 py-2 text-sm"
        />
        <button
          type="submit"
          disabled={creando}
          className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-neutral-800 disabled:opacity-50"
        >
          Agregar almacen
        </button>
        {archivados > 0 && (
          <label className="flex items-center gap-2 text-sm text-neutral-500">
            <input
              type="checkbox"
              checked={verArchivados}
              onChange={(e) => setVerArchivados(e.target.checked)}
              className="rounded border-neutral-300"
            />
            Ver {archivados} desactivado{archivados === 1 ? "" : "s"}
          </label>
        )}
      </form>

      {(estado?.error || error) && (
        <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {estado?.error ?? error}
        </p>
      )}

      {almacenes.length === 0 ? (
        <p className="rounded-xl border border-dashed border-neutral-200 px-4 py-8 text-center text-sm text-neutral-400">
          Todavia no hay almacenes. Crea los que de verdad separas al contar: Barra, Cocina,
          Bodega.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white shadow-sm">
          <table className="w-full text-sm">
            <thead className="border-b border-neutral-200 bg-neutral-50 text-neutral-500">
              <tr>
                <th className="px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-[0.08em]">
                  Almacen
                </th>
                {sucursales.map((s) => (
                  <th
                    key={s.id}
                    className="px-3 py-3 text-center text-[11px] font-semibold uppercase tracking-[0.08em]"
                  >
                    {s.name}
                  </th>
                ))}
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {visibles.map((a) => (
                <tr key={a.id} className="border-t border-neutral-100">
                  <td className="px-4 py-2">
                    {editando === a.id ? (
                      <input
                        autoFocus
                        defaultValue={a.name}
                        maxLength={60}
                        onBlur={(e) => {
                          setEditando(null);
                          if (e.target.value.trim() !== a.name) {
                            correr(() => renombrarAlmacen(a.id, e.target.value));
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") e.currentTarget.blur();
                          if (e.key === "Escape") setEditando(null);
                        }}
                        className="w-56 rounded-md border border-neutral-300 px-2 py-1 text-sm"
                      />
                    ) : (
                      <button
                        type="button"
                        onClick={() => setEditando(a.id)}
                        title="Cambiar el nombre"
                        className={`font-medium hover:underline ${
                          a.archivado ? "text-neutral-400 line-through" : "text-neutral-900"
                        }`}
                      >
                        {a.name}
                      </button>
                    )}
                  </td>
                  {sucursales.map((s) => {
                    const tiene = a.sucursalIds.includes(s.id);
                    const esOmision = s.defaultWarehouseId === a.id;
                    return (
                      <td key={s.id} className="px-3 py-2 text-center">
                        <div className="flex flex-col items-center gap-1">
                          <input
                            type="checkbox"
                            checked={tiene}
                            disabled={pendiente || a.archivado}
                            onChange={(e) => correr(() => cambiarSucursal(a.id, s.id, e.target.checked))}
                            title={`${s.name} tiene ${a.name}`}
                            className="rounded border-neutral-300 disabled:opacity-40"
                          />
                          {tiene && !a.archivado && (
                            <button
                              type="button"
                              disabled={pendiente}
                              onClick={() =>
                                correr(() => ponerAlmacenPorOmision(s.id, esOmision ? null : a.id))
                              }
                              title={
                                esOmision
                                  ? "Es el almacen por omision de esta sucursal. Clic para quitarlo."
                                  : "Ponerlo como almacen por omision de esta sucursal"
                              }
                              className={`text-[10px] uppercase tracking-wide ${
                                esOmision
                                  ? "font-semibold text-amber-600"
                                  : "text-neutral-300 hover:text-neutral-500"
                              }`}
                            >
                              {esOmision ? "omision" : "·"}
                            </button>
                          )}
                        </div>
                      </td>
                    );
                  })}
                  <td className="px-4 py-2 text-right">
                    <button
                      type="button"
                      disabled={pendiente}
                      onClick={() => correr(() => archivarAlmacen(a.id, !a.archivado))}
                      className="text-xs text-neutral-400 hover:text-neutral-700 hover:underline"
                    >
                      {a.archivado ? "Reactivar" : "Desactivar"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="text-xs text-neutral-400">
        La palomita dice que esa sucursal tiene ese almacen. <b>Omision</b> marca a cual se
        descuenta lo que no dice de cual: las ventas toman el almacen del platillo, y este es el
        respaldo para los platillos sin almacen asignado.
      </p>
    </div>
  );
}
