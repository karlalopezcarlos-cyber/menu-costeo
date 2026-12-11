"use client";

import { useActionState, useEffect, useState } from "react";
import Link from "next/link";
import { formatMoney } from "@/lib/format";
import type { CuentaConSaldo } from "@/lib/cuentas/cuentas";
import { archivarCuenta, borrarCuenta, crearCuenta, registrarTraspaso, type CuentaState } from "./actions";
import { todayDateInputValue } from "@/lib/date-inputs";

export type BitacoraFila = {
  id: string;
  cuenta: string;
  mensaje: string;
  quien: string;
  cuando: string;
};

type Pestana = "cuentas" | "bitacora";

const vacio: CuentaState = {};

export default function AccountsShell({
  cuentas,
  bitacora,
  sucursalNombre,
}: {
  cuentas: CuentaConSaldo[];
  bitacora: BitacoraFila[];
  sucursalNombre: string;
}) {
  const [pestana, setPestana] = useState<Pestana>("cuentas");
  const [abierto, setAbierto] = useState<"ninguno" | "cuenta" | "traspaso">("ninguno");

  const activas = cuentas.filter((c) => c.activa);
  const archivadas = cuentas.filter((c) => !c.activa);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-1 rounded-lg bg-neutral-100 p-1">
          {([
            ["cuentas", "Cuentas"],
            ["bitacora", "Bitacora"],
          ] as const).map(([clave, texto]) => (
            <button
              key={clave}
              type="button"
              onClick={() => setPestana(clave)}
              className={`rounded-md px-3.5 py-1.5 text-sm font-medium transition-colors ${
                pestana === clave ? "bg-white text-neutral-900 shadow-xs" : "text-neutral-600 hover:text-neutral-900"
              }`}
            >
              {texto}
            </button>
          ))}
        </div>

        {pestana === "cuentas" && (
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setAbierto(abierto === "traspaso" ? "ninguno" : "traspaso")}
              disabled={activas.length < 2}
              title={activas.length < 2 ? "Hacen falta dos cuentas para poder traspasar" : undefined}
              className="rounded-md border border-neutral-200 bg-white px-3.5 py-2 text-sm font-medium text-neutral-700 shadow-xs transition-colors hover:border-neutral-300 hover:bg-neutral-50 disabled:opacity-50"
            >
              Traspaso entre cuentas
            </button>
            <button
              type="button"
              onClick={() => setAbierto(abierto === "cuenta" ? "ninguno" : "cuenta")}
              className="rounded-md bg-neutral-900 px-3.5 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-neutral-800"
            >
              Nueva cuenta
            </button>
          </div>
        )}
      </div>

      {pestana === "cuentas" && abierto === "cuenta" && (
        <FormularioCuenta sucursalNombre={sucursalNombre} onListo={() => setAbierto("ninguno")} />
      )}
      {pestana === "cuentas" && abierto === "traspaso" && (
        <FormularioTraspaso cuentas={activas} onListo={() => setAbierto("ninguno")} />
      )}

      {pestana === "cuentas" ? (
        <TablaCuentas activas={activas} archivadas={archivadas} />
      ) : (
        <TablaBitacora filas={bitacora} />
      )}
    </div>
  );
}

function TablaCuentas({ activas, archivadas }: { activas: CuentaConSaldo[]; archivadas: CuentaConSaldo[] }) {
  if (activas.length === 0 && archivadas.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-neutral-300 bg-white p-10 text-center">
        <p className="text-sm font-medium text-neutral-700">Todavia no hay cuentas.</p>
        <p className="mt-1 text-sm text-neutral-500">
          Empieza por las dos que todo negocio tiene: la caja de efectivo y la cuenta del banco.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-sm">
        <table className="min-w-full text-sm">
          <thead className="bg-neutral-50 text-left text-xs font-semibold uppercase tracking-wide text-neutral-500">
            <tr>
              <th className="px-4 py-3">Cuenta</th>
              <th className="px-4 py-3">Alcance</th>
              <th className="px-4 py-3 text-right">Saldo</th>
              <th className="px-4 py-3 text-right">Conciliado</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {activas.map((c) => (
              <tr key={c.id} className="hover:bg-neutral-50">
                <td className="px-4 py-3">
                  <Link href={`/accounts/${c.id}`} className="font-medium text-neutral-900 hover:underline">
                    {c.nombre}
                  </Link>
                  <p className="text-xs text-neutral-500">
                    {c.tipo === "EFECTIVO" ? "Efectivo" : c.banco ? `Banco · ${c.banco}` : "Banco"}
                    {c.ultimos4 ? ` ****${c.ultimos4}` : ""}
                  </p>
                </td>
                <td className="px-4 py-3 text-neutral-600">
                  {c.sucursalId ? (c.sucursalNombre ?? "Sucursal") : "Toda la empresa"}
                </td>
                <td className="px-4 py-3 text-right font-semibold tabular-nums text-neutral-900">
                  {formatMoney(c.saldo)}
                </td>
                <td className="px-4 py-3 text-right tabular-nums text-neutral-600">
                  {formatMoney(c.saldoConciliado)}
                  {c.sinConciliar > 0 && (
                    <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                      {c.sinConciliar} sin conciliar
                    </span>
                  )}
                  {c.saldoInicial !== 0 && (
                    <p className="mt-0.5 text-[11px] text-neutral-400">
                      {c.conciliados === 0 ? "es el saldo inicial" : "incluye el saldo inicial"}
                    </p>
                  )}
                </td>
                <td className="px-4 py-3 text-right">
                  <span className="inline-flex items-center gap-3">
                    <form action={archivarCuenta} className="inline">
                      <input type="hidden" name="accountId" value={c.id} />
                      <input type="hidden" name="activar" value="0" />
                      <button
                        type="submit"
                        className="text-xs font-medium text-neutral-400 transition-colors hover:text-neutral-700"
                      >
                        Archivar
                      </button>
                    </form>
                    <BotonBorrar cuenta={c} />
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {archivadas.length > 0 && (
        <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">Archivadas</p>
          <p className="mt-1 text-xs text-neutral-500">
            Ya no se puede mover dinero en ellas, pero su historial y su saldo siguen ahi.
          </p>
          <ul className="mt-3 space-y-2">
            {archivadas.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-3 text-sm">
                <Link href={`/accounts/${c.id}`} className="text-neutral-700 hover:underline">
                  {c.nombre}
                </Link>
                <span className="flex items-center gap-3">
                  <span className="tabular-nums text-neutral-500">{formatMoney(c.saldo)}</span>
                  <form action={archivarCuenta}>
                    <input type="hidden" name="accountId" value={c.id} />
                    <input type="hidden" name="activar" value="1" />
                    <button type="submit" className="text-xs font-medium text-brand-600 hover:underline">
                      Reactivar
                    </button>
                  </form>
                  <BotonBorrar cuenta={c} />
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function TablaBitacora({ filas }: { filas: BitacoraFila[] }) {
  if (filas.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-neutral-300 bg-white p-10 text-center text-sm text-neutral-500">
        Todavia no hay nada que contar.
      </div>
    );
  }
  return (
    <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-sm">
      <table className="min-w-full text-sm">
        <thead className="bg-neutral-50 text-left text-xs font-semibold uppercase tracking-wide text-neutral-500">
          <tr>
            <th className="px-4 py-3">Cuando</th>
            <th className="px-4 py-3">Quien</th>
            <th className="px-4 py-3">Cuenta</th>
            <th className="px-4 py-3">Que paso</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-neutral-100">
          {filas.map((f) => (
            <tr key={f.id}>
              <td className="whitespace-nowrap px-4 py-3 text-neutral-500">{f.cuando}</td>
              <td className="px-4 py-3 text-neutral-700">{f.quien}</td>
              <td className="px-4 py-3 text-neutral-600">{f.cuenta}</td>
              <td className="px-4 py-3 text-neutral-700">{f.mensaje}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function FormularioCuenta({ sucursalNombre, onListo }: { sucursalNombre: string; onListo: () => void }) {
  const [state, formAction, pending] = useActionState(crearCuenta, vacio);
  // La cuenta ya quedo: el formulario se cierra solo y la lista de atras ya trae la nueva.
  useEffect(() => {
    if (state.ok) onListo();
  }, [state.ok, onListo]);

  return (
    <form action={formAction} className="space-y-4 rounded-xl border border-neutral-200 bg-white p-5 shadow-sm">
      <p className="text-sm font-medium text-neutral-800">Nueva cuenta</p>
      <div className="grid gap-4 sm:grid-cols-3">
        <label className="space-y-1">
          <span className="text-sm font-medium text-neutral-700">Nombre</span>
          <input
            name="name"
            required
            placeholder="Efectivo, Banorte, Caja chica"
            className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm shadow-xs focus:border-neutral-400 focus:outline-none"
          />
        </label>
        <label className="space-y-1">
          <span className="text-sm font-medium text-neutral-700">Tipo</span>
          <select
            name="kind"
            defaultValue="EFECTIVO"
            className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm shadow-xs focus:border-neutral-400 focus:outline-none"
          >
            <option value="EFECTIVO">Efectivo</option>
            <option value="BANCO">Banco</option>
          </select>
        </label>
        <label className="space-y-1">
          <span className="text-sm font-medium text-neutral-700">Quien la ve</span>
          <select
            name="alcance"
            defaultValue="sucursal"
            className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm shadow-xs focus:border-neutral-400 focus:outline-none"
          >
            <option value="sucursal">Solo {sucursalNombre}</option>
            <option value="empresa">Toda la empresa</option>
          </select>
        </label>
        <label className="space-y-1">
          <span className="text-sm font-medium text-neutral-700">Banco (opcional)</span>
          <input
            name="bank"
            placeholder="Banorte"
            className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm shadow-xs focus:border-neutral-400 focus:outline-none"
          />
        </label>
        <label className="space-y-1">
          <span className="text-sm font-medium text-neutral-700">Ultimos 4 digitos</span>
          <input
            name="last4"
            inputMode="numeric"
            maxLength={4}
            placeholder="1234"
            className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm tabular-nums shadow-xs focus:border-neutral-400 focus:outline-none"
          />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="space-y-1">
            <span className="text-sm font-medium text-neutral-700">Desde</span>
            <input
              name="openingDate"
              type="date"
              required
              defaultValue={todayDateInputValue()}
              className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm shadow-xs focus:border-neutral-400 focus:outline-none"
            />
          </label>
          <label className="space-y-1">
            <span className="text-sm font-medium text-neutral-700">Saldo inicial</span>
            <input
              name="openingBalance"
              type="number"
              step="0.01"
              min="0"
              defaultValue="0"
              className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm tabular-nums shadow-xs focus:border-neutral-400 focus:outline-none"
            />
          </label>
        </div>
      </div>
      <p className="text-xs text-neutral-500">
        El saldo inicial es lo que habia el dia que la das de alta. De ahi en adelante el saldo
        lo arman los movimientos, y el inicial ya no se puede editar: moverlo cambiaria el saldo
        de hoy sin que ningun movimiento lo explique.
      </p>
      {state.error && <p className="text-sm text-red-600">{state.error}</p>}
      <div className="flex gap-3">
        <button
          type="submit"
          disabled={pending}
          className="rounded-md bg-neutral-900 px-3.5 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-neutral-800 disabled:opacity-50"
        >
          {pending ? "Guardando..." : "Crear cuenta"}
        </button>
        <button
          type="button"
          onClick={onListo}
          className="rounded-md border border-neutral-200 bg-white px-3.5 py-2 text-sm font-medium text-neutral-700 shadow-xs hover:bg-neutral-50"
        >
          Cancelar
        </button>
      </div>
    </form>
  );
}

function FormularioTraspaso({ cuentas, onListo }: { cuentas: CuentaConSaldo[]; onListo: () => void }) {
  const [state, formAction, pending] = useActionState(registrarTraspaso, vacio);
  useEffect(() => {
    if (state.ok) onListo();
  }, [state.ok, onListo]);

  return (
    <form action={formAction} className="space-y-4 rounded-xl border border-neutral-200 bg-white p-5 shadow-sm">
      <p className="text-sm font-medium text-neutral-800">Traspaso entre cuentas</p>
      <div className="grid gap-4 sm:grid-cols-4">
        <label className="space-y-1">
          <span className="text-sm font-medium text-neutral-700">Sale de</span>
          <select
            name="origenId"
            required
            className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm shadow-xs focus:border-neutral-400 focus:outline-none"
          >
            <option value="">Elige...</option>
            {cuentas.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nombre} ({formatMoney(c.saldo)})
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1">
          <span className="text-sm font-medium text-neutral-700">Entra a</span>
          <select
            name="destinoId"
            required
            className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm shadow-xs focus:border-neutral-400 focus:outline-none"
          >
            <option value="">Elige...</option>
            {cuentas.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nombre} ({formatMoney(c.saldo)})
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1">
          <span className="text-sm font-medium text-neutral-700">Monto</span>
          <input
            name="amount"
            type="number"
            step="0.01"
            min="0"
            required
            className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm tabular-nums shadow-xs focus:border-neutral-400 focus:outline-none"
          />
        </label>
        <label className="space-y-1">
          <span className="text-sm font-medium text-neutral-700">Fecha</span>
          <input
            name="date"
            type="date"
            required
            defaultValue={todayDateInputValue()}
            className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm shadow-xs focus:border-neutral-400 focus:outline-none"
          />
        </label>
      </div>
      <label className="block space-y-1">
        <span className="text-sm font-medium text-neutral-700">Nota (opcional)</span>
        <input
          name="note"
          placeholder="Deposito del corte del viernes"
          className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm shadow-xs focus:border-neutral-400 focus:outline-none"
        />
      </label>
      {state.error && <p className="text-sm text-red-600">{state.error}</p>}
      <div className="flex gap-3">
        <button
          type="submit"
          disabled={pending}
          className="rounded-md bg-neutral-900 px-3.5 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-neutral-800 disabled:opacity-50"
        >
          {pending ? "Guardando..." : "Registrar traspaso"}
        </button>
        <button
          type="button"
          onClick={onListo}
          className="rounded-md border border-neutral-200 bg-white px-3.5 py-2 text-sm font-medium text-neutral-700 shadow-xs hover:bg-neutral-50"
        >
          Cancelar
        </button>
      </div>
    </form>
  );
}

/**
 * Borrar de raiz, para la cuenta que se dio de alta por error.
 *
 * Solo aparece cuando de verdad se puede borrar. Esa decision viene calculada desde el
 * servidor con los mismos candados que aplica la accion, y no se deduce aqui: antes se miraba
 * nada mas si tenia movimientos, se enseno en una cuenta que tenia otra cosa, y al darle salio
 * una pantalla de error. Un boton que se ve pero no funciona se lee como que la app esta rota,
 * no como que la regla es esa.
 *
 * Y lleva confirmacion con el nombre adentro, porque "Archivar" y "Eliminar" quedan a dos
 * centimetros uno del otro y solo uno de los dos se puede deshacer.
 */
function BotonBorrar({ cuenta }: { cuenta: CuentaConSaldo }) {
  if (!cuenta.puedeBorrarse) return null;
  return (
    <form
      action={borrarCuenta}
      className="inline"
      onSubmit={(e) => {
        if (
          !confirm(
            `Esto borra "${cuenta.nombre}" para siempre y no se puede deshacer. ` +
              "No tiene movimientos, asi que no se pierde dinero. ¿La borro?",
          )
        ) {
          e.preventDefault();
        }
      }}
    >
      <input type="hidden" name="accountId" value={cuenta.id} />
      <button
        type="submit"
        title="Borrarla de raiz. Solo se puede porque no tiene movimientos."
        className="text-xs font-medium text-neutral-400 transition-colors hover:text-red-600"
      >
        Eliminar
      </button>
    </form>
  );
}
