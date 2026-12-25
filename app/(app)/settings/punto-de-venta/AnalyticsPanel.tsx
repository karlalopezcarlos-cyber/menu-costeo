"use client";

import { useActionState, useState, useTransition } from "react";
import {
  asignarEmpresa,
  bajarUnDia,
  cambiarEstadoAnalytics,
  cargarUnDia,
  empresasDisponibles,
  guardarConexionAnalytics,
  refrescarHoy,
  type EstadoAnalytics,
} from "./analytics-actions";

export interface DescargaFila {
  id: string;
  fecha: string;
  firme: boolean;
  renglones: number;
  total: string;
  estado: string;
  detalle: string | null;
  bajadaEn: string;
  /** Lo que Fondo ya tiene cargado como venta de ese dia, para poder comparar. null = nada. */
  yaEnFondo: string | null;
  /** Ya se convirtio en ventas de Fondo. */
  cargada: boolean;
}

export default function AnalyticsPanel({
  sucursal,
  conexion,
  empresa,
  descargas,
  esDueno,
  hoy,
}: {
  sucursal: string;
  conexion: { correo: string; activa: boolean; ultimaEntrada: string | null; ultimoError: string | null } | null;
  empresa: { idEmpresa: string; nombreAlla: string } | null;
  descargas: DescargaFila[];
  esDueno: boolean;
  hoy: string;
}) {
  const [estadoGuardar, accionGuardar, guardando] = useActionState<EstadoAnalytics, FormData>(
    guardarConexionAnalytics,
    {},
  );
  const [estadoAsignar, accionAsignar, asignando] = useActionState<EstadoAnalytics, FormData>(
    asignarEmpresa,
    {},
  );
  const [estadoDia, accionDia, bajandoDia] = useActionState<EstadoAnalytics, FormData>(
    bajarUnDia,
    {},
  );
  const [cambiandoClave, setCambiandoClave] = useState(false);
  const [listado, setListado] = useState<{ idEmpresa: string; nombre: string }[] | null>(null);
  const [errorListado, setErrorListado] = useState<string | null>(null);
  const [resultado, setResultado] = useState<EstadoAnalytics>({});
  const [trabajando, startTrabajo] = useTransition();

  function pedirEmpresas() {
    setErrorListado(null);
    startTrabajo(async () => {
      const r = await empresasDisponibles();
      if (r.error) setErrorListado(r.error);
      else setListado(r.empresas ?? []);
    });
  }

  function refrescar() {
    setResultado({});
    startTrabajo(async () => setResultado(await refrescarHoy()));
  }

  function cargar(id: string) {
    setResultado({});
    startTrabajo(async () => setResultado(await cargarUnDia(id)));
  }

  function prenderApagar(activa: boolean) {
    setResultado({});
    startTrabajo(async () => setResultado(await cambiarEstadoAnalytics(activa)));
  }

  // --- Todavia no hay conexion -------------------------------------------------------------
  if (!conexion || cambiandoClave) {
    if (!esDueno) {
      return (
        <Caja>
          <p className="text-sm text-neutral-500">
            Esta organizacion todavia no esta conectada a Soft Restaurant Admin. Lo configura el
            dueno de la cuenta.
          </p>
        </Caja>
      );
    }
    return (
      <Caja>
        <p className="text-sm text-neutral-600">
          {conexion
            ? "Teclea la contrasena nueva. Fondo entra al portal para comprobarla antes de guardarla."
            : "Con tu cuenta de Soft Restaurant Admin, Fondo baja las ventas solo. Antes de guardar nada, entra al portal para comprobar que la contrasena sirve."}
        </p>
        <form action={accionGuardar} className="mt-3 space-y-3">
          <div>
            <label htmlFor="correo" className="block text-xs font-medium text-neutral-600">
              Correo de Soft Restaurant Admin
            </label>
            <input
              id="correo"
              name="correo"
              type="email"
              required
              defaultValue={conexion?.correo ?? ""}
              className="mt-1 w-full max-w-sm rounded-md border border-neutral-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label htmlFor="clave" className="block text-xs font-medium text-neutral-600">
              Contrasena
            </label>
            <input
              id="clave"
              name="clave"
              type="password"
              required
              autoComplete="off"
              className="mt-1 w-full max-w-sm rounded-md border border-neutral-300 px-3 py-2 text-sm"
            />
            <p className="mt-1 text-xs text-neutral-500">
              Se guarda cifrada. Fondo la usa solo para entrar a pedir los reportes.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="submit"
              disabled={guardando}
              className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800 disabled:opacity-50"
            >
              {guardando ? "Entrando al portal..." : "Conectar"}
            </button>
            {conexion && (
              <button
                type="button"
                onClick={() => setCambiandoClave(false)}
                className="text-sm text-neutral-500 hover:text-neutral-800"
              >
                Cancelar
              </button>
            )}
          </div>
        </form>
        <Mensajes estado={estadoGuardar} />
      </Caja>
    );
  }

  // --- Ya conectada ------------------------------------------------------------------------
  return (
    <Caja>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm font-medium text-neutral-800">{conexion.correo}</p>
          <p className="text-xs text-neutral-500">
            {conexion.ultimoError
              ? `Ultimo intento fallo: ${conexion.ultimoError}`
              : conexion.ultimaEntrada
                ? `Ultima vez que entro: ${conexion.ultimaEntrada}`
                : "Todavia no ha entrado."}
          </p>
        </div>
        <span
          className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
            conexion.activa ? "bg-emerald-600 text-white" : "bg-neutral-200 text-neutral-700"
          }`}
        >
          {conexion.activa ? "activa" : "apagada"}
        </span>
      </div>

      {/* Que empresa de alla es esta sucursal */}
      <div className="mt-4 rounded-lg border border-neutral-200 bg-neutral-50 p-3">
        <p className="text-xs font-medium text-neutral-700">
          Que empresa de Analytics es <strong>{sucursal}</strong>
        </p>
        {empresa ? (
          <p className="mt-1 text-sm text-neutral-800">
            {empresa.nombreAlla}{" "}
            <span className="text-xs text-neutral-400">(numero {empresa.idEmpresa})</span>
          </p>
        ) : (
          <p className="mt-1 text-sm text-amber-700">
            Sin asignar. Mientras no lo digas, Fondo no sabe cuales ventas son de esta sucursal.
          </p>
        )}

        {esDueno && (
          <div className="mt-2">
            {listado === null ? (
              <button
                type="button"
                onClick={pedirEmpresas}
                disabled={trabajando}
                className="text-xs font-medium text-brand-700 hover:underline disabled:opacity-50"
              >
                {trabajando ? "Preguntando al portal..." : empresa ? "Cambiar" : "Ver las empresas"}
              </button>
            ) : (
              <form action={accionAsignar} className="flex flex-wrap items-center gap-2">
                <select
                  name="empresa"
                  defaultValue={empresa ? `${empresa.idEmpresa}|${empresa.nombreAlla}` : ""}
                  className="rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
                >
                  <option value="">Elige una...</option>
                  {listado.map((e) => (
                    <option key={e.idEmpresa} value={`${e.idEmpresa}|${e.nombre}`}>
                      {e.nombre}
                    </option>
                  ))}
                </select>
                <button
                  type="submit"
                  disabled={asignando}
                  className="rounded-md bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-neutral-800 disabled:opacity-50"
                >
                  Guardar
                </button>
              </form>
            )}
            {errorListado && <p className="mt-1 text-xs text-red-600">{errorListado}</p>}
            <Mensajes estado={estadoAsignar} chico />
          </div>
        )}
      </div>

      {/* Acciones */}
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={refrescar}
          disabled={trabajando || !empresa || !conexion.activa}
          className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800 disabled:opacity-50"
        >
          {trabajando ? "Bajando..." : "Refrescar el dia de hoy"}
        </button>
        {esDueno && (
          <>
            <button
              type="button"
              onClick={() => prenderApagar(!conexion.activa)}
              disabled={trabajando}
              className="text-sm text-neutral-500 hover:text-neutral-800 disabled:opacity-50"
            >
              {conexion.activa ? "Apagar" : "Prender"}
            </button>
            <button
              type="button"
              onClick={() => setCambiandoClave(true)}
              className="text-sm text-neutral-500 hover:text-neutral-800"
            >
              Cambiar contrasena
            </button>
          </>
        )}
      </div>
      <Mensajes estado={resultado} />

      {/* Un dia cualquiera */}
      {empresa && (
        <div className="mt-5 rounded-lg bg-neutral-50 p-4">
          <p className="text-sm font-medium text-neutral-700">Bajar otro dia</p>
          <p className="mt-1 text-xs text-neutral-500">
            Para rellenar un dia que falte, y para comprobar: escoge uno que ya hayas subido a
            mano y mira si los dos totales coinciden.
          </p>
          <form action={accionDia} className="mt-2 flex flex-wrap items-center gap-2">
            <input
              type="date"
              name="fecha"
              max={hoy}
              required
              className="rounded-lg border border-neutral-300 px-3 py-2 text-sm"
            />
            <button
              type="submit"
              disabled={bajandoDia}
              className="rounded-lg bg-neutral-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
            >
              {bajandoDia ? "Bajando..." : "Bajar ese dia"}
            </button>
          </form>
          <Mensajes estado={estadoDia} chico />
        </div>
      )}

      {/* Lo que se ha bajado */}
      <div className="mt-5">
        <p className="text-sm font-medium text-neutral-700">Dias bajados</p>
        {descargas.length === 0 ? (
          <p className="mt-1 text-sm text-neutral-500">Todavia no se ha bajado ningun dia.</p>
        ) : (
          <ul className="mt-2 divide-y divide-neutral-100 text-sm">
            {descargas.map((d) => (
              <li key={d.id} className="flex flex-wrap items-baseline gap-x-2 py-2">
                <span className="font-medium text-neutral-800">{d.fecha}</span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                    d.estado === "ERROR"
                      ? "bg-red-100 text-red-800"
                      : d.firme
                        ? "bg-emerald-600 text-white"
                        : "bg-amber-100 text-amber-800"
                  }`}
                >
                  {d.estado === "ERROR" ? "error" : d.firme ? "firme" : "provisional"}
                </span>
                <span className="text-neutral-600">
                  {d.renglones} {d.renglones === 1 ? "producto" : "productos"} · {d.total}
                </span>
                <span className="text-xs text-neutral-400">bajado {d.bajadaEn}</span>
                {d.estado !== "ERROR" && d.renglones > 0 && (
                  <button
                    type="button"
                    onClick={() => cargar(d.id)}
                    disabled={trabajando}
                    className="text-xs font-medium text-amber-700 underline underline-offset-2 hover:text-amber-900 disabled:opacity-50"
                  >
                    {d.cargada ? "Volver a cargarlo" : "Cargarlo como venta"}
                  </button>
                )}
                {d.yaEnFondo && (
                  <span className="w-full text-xs text-neutral-500">
                    En Fondo ya hay {d.yaEnFondo} cargados de ese dia
                  </span>
                )}
                {d.detalle && <p className="w-full text-xs text-red-600">{d.detalle}</p>}
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-xs text-neutral-500">
          <strong>Provisional</strong> es el dia todavia corriendo: sirve para mirar como va, pero
          no descuenta inventario ni entra al estado de resultados. <strong>Firme</strong> es el
          dia ya cerrado, y ese ya no se mueve.
        </p>
        <p className="mt-2 text-xs text-neutral-500">
          <strong>Bajado</strong> es que Fondo ya tiene la lista; <strong>cargado</strong> es que
          ya son ventas. Al cargarlo, los platillos que Fondo no conozca se quedan esperando en
          Ventas &rarr; Vinculaciones, y en cuanto les digas que receta son, su dinero entra solo.
          Un dia cargado se puede borrar desde Ventas, igual que uno subido por archivo.
        </p>
      </div>
    </Caja>
  );
}

function Caja({ children }: { children: React.ReactNode }) {
  return <div className="rounded-xl border border-neutral-200 bg-white p-5 shadow-sm">{children}</div>;
}

function Mensajes({ estado, chico }: { estado: EstadoAnalytics; chico?: boolean }) {
  const clase = chico ? "mt-1 text-xs" : "mt-3 text-sm";
  if (estado.error) return <p className={`${clase} text-red-600`}>{estado.error}</p>;
  if (estado.aviso) return <p className={`${clase} text-emerald-700`}>{estado.aviso}</p>;
  return null;
}
