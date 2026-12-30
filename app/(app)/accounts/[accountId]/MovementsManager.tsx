"use client";

import { useActionState, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { formatMoney } from "@/lib/format";
import { todayDateInputValue } from "@/lib/date-inputs";
import {
  borrarMovimiento,
  conciliarMovimientos,
  registrarMovimiento,
  ponerSaldoReal,
  type CuentaState,
} from "../actions";
import type { MovementOrigin } from "@/generated/prisma/client";

export type MovimientoFila = {
  id: string;
  fecha: string;
  entra: boolean;
  monto: number;
  origen: MovementOrigin;
  concepto: string;
  nota: string | null;
  conciliado: boolean;
  quien: string;
  sucursal: string | null;
};

export type BitacoraFila = { id: string; mensaje: string; quien: string; cuando: string };

const ORIGEN: Record<MovementOrigin, string> = {
  VENTA: "Venta del dia",
  GASTO: "Gasto",
  PAGO_PROVEEDOR: "Pago a proveedor",
  TRASPASO: "Traspaso",
  AJUSTE: "Capturado a mano",
  OTRO_INGRESO: "Otro ingreso",
  NOTA_DE_CREDITO: "Nota de credito",
};

const vacio: CuentaState = {};

export default function MovementsManager({
  cuentaId,
  cuentaActiva,
  movimientos,
  desde,
  hasta,
  entradas,
  salidas,
  saldoInicial,
  saldoActual,
  desdeCuando,
  bitacora,
}: {
  cuentaId: string;
  cuentaActiva: boolean;
  movimientos: MovimientoFila[];
  desde: string;
  hasta: string;
  entradas: number;
  salidas: number;
  saldoInicial: number;
  /** Lo que el sistema dice que hay hoy. Solo para ensenarlo al ajustar. */
  saldoActual: number;
  desdeCuando: string;
  bitacora: BitacoraFila[];
}) {
  const router = useRouter();
  const params = useSearchParams();
  const [pestana, setPestana] = useState<"movimientos" | "bitacora">("movimientos");
  const [capturando, setCapturando] = useState(false);
  const [ajustando, setAjustando] = useState(false);
  const [seleccion, setSeleccion] = useState<Set<string>>(new Set());
  const [trabajando, startTrabajo] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function cambiarPeriodo(campo: "from" | "to", valor: string) {
    const siguientes = new URLSearchParams(params.toString());
    siguientes.set(campo, valor);
    router.push(`?${siguientes.toString()}`);
  }

  function alternar(id: string) {
    setSeleccion((previa) => {
      const copia = new Set(previa);
      if (copia.has(id)) copia.delete(id);
      else copia.add(id);
      return copia;
    });
  }

  const seleccionados = useMemo(() => [...seleccion], [seleccion]);
  const todosConciliados = seleccionados.length > 0 && seleccionados.every((id) => movimientos.find((m) => m.id === id)?.conciliado);

  // Se cuentan solo los de la pantalla: el periodo se puede cambiar con una seleccion
  // viva, y entonces "todos" tendria que significar todos los que se estan viendo.
  const visiblesElegidos = useMemo(
    () => movimientos.filter((m) => seleccion.has(m.id)).length,
    [movimientos, seleccion],
  );
  const todosElegidos = movimientos.length > 0 && visiblesElegidos === movimientos.length;

  /** La palomita del encabezado se pinta a medias cuando hay algunos, no todos. */
  const casillaDeTodos = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (casillaDeTodos.current) {
      casillaDeTodos.current.indeterminate = visiblesElegidos > 0 && !todosElegidos;
    }
  }, [visiblesElegidos, todosElegidos]);

  function alternarTodos() {
    setSeleccion((previa) => {
      const copia = new Set(previa);
      // Toca solo los que se estan viendo; si habia otros de un periodo anterior, se quedan.
      for (const m of movimientos) {
        if (todosElegidos) copia.delete(m.id);
        else copia.add(m.id);
      }
      return copia;
    });
  }

  function conciliar(conciliarlos: boolean) {
    setError(null);
    startTrabajo(async () => {
      try {
        await conciliarMovimientos(cuentaId, seleccionados, conciliarlos);
        setSeleccion(new Set());
        router.refresh();
      } catch (e) {
        setError(e instanceof Error ? e.message : "No se pudo conciliar.");
      }
    });
  }

  function quitar(fila: MovimientoFila) {
    const aviso =
      `Vas a quitar ${fila.entra ? "la entrada" : "la salida"} de ${formatMoney(fila.monto)} del ${fila.fecha}: ${fila.concepto}.\n\n` +
      (fila.origen === "TRASPASO"
        ? "Es un traspaso, asi que se va tambien su otra mitad en la otra cuenta.\n\n"
        : fila.origen === "GASTO" || fila.origen === "PAGO_PROVEEDOR"
          ? "El gasto o el pago siguen capturados: lo que se quita es la cuenta con que se pagaron.\n\n"
          : "") +
      "Esto no se puede deshacer. ¿Lo quito?";
    if (!confirm(aviso)) return;

    setError(null);
    startTrabajo(async () => {
      try {
        await borrarMovimiento(fila.id);
        router.refresh();
      } catch (e) {
        setError(e instanceof Error ? e.message : "No se pudo quitar el movimiento.");
      }
    });
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-1 rounded-lg bg-neutral-100 p-1">
          {([
            ["movimientos", "Movimientos"],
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

        {pestana === "movimientos" && (
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 text-sm text-neutral-600">
              Desde
              <input
                type="date"
                value={desde}
                onChange={(e) => cambiarPeriodo("from", e.target.value)}
                className="rounded-md border border-neutral-200 px-2.5 py-1.5 text-sm shadow-xs focus:border-neutral-400 focus:outline-none"
              />
            </label>
            <label className="flex items-center gap-2 text-sm text-neutral-600">
              Hasta
              <input
                type="date"
                value={hasta}
                onChange={(e) => cambiarPeriodo("to", e.target.value)}
                className="rounded-md border border-neutral-200 px-2.5 py-1.5 text-sm shadow-xs focus:border-neutral-400 focus:outline-none"
              />
            </label>
            {cuentaActiva && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setAjustando(false);
                    setCapturando((v) => !v);
                  }}
                  className="rounded-md bg-neutral-900 px-3.5 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-neutral-800"
                >
                  Capturar movimiento
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCapturando(false);
                    setAjustando((v) => !v);
                  }}
                  className="rounded-md border border-neutral-200 bg-white px-3.5 py-2 text-sm font-medium text-neutral-700 shadow-xs transition-colors hover:bg-neutral-50"
                >
                  Poner saldo real
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {pestana === "bitacora" ? (
        <Bitacora filas={bitacora} />
      ) : (
        <>
          {capturando && <FormularioMovimiento cuentaId={cuentaId} onListo={() => setCapturando(false)} />}
          {ajustando && (
            <FormularioSaldoReal
              cuentaId={cuentaId}
              saldoActual={saldoActual}
              onListo={() => setAjustando(false)}
            />
          )}

          <div className="grid gap-3 sm:grid-cols-3">
            <Tarjeta titulo="Entro en el periodo" valor={formatMoney(entradas)} />
            <Tarjeta titulo="Salio en el periodo" valor={formatMoney(salidas)} />
            <Tarjeta
              titulo="Saldo inicial"
              valor={formatMoney(saldoInicial)}
              pie={`la cuenta arranca el ${desdeCuando}`}
            />
          </div>

          {error && <p className="text-sm text-red-600">{error}</p>}

          {seleccionados.length > 0 && (
            <div className="flex flex-wrap items-center gap-3 rounded-lg border border-brand-200 bg-brand-50 p-3 text-sm">
              <span className="font-medium text-neutral-800">
                {seleccionados.length} {seleccionados.length === 1 ? "movimiento" : "movimientos"} seleccionados
              </span>
              <button
                type="button"
                disabled={trabajando}
                onClick={() => conciliar(!todosConciliados)}
                className="rounded-md bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-neutral-800 disabled:opacity-50"
              >
                {todosConciliados ? "Quitar conciliacion" : "Marcar como conciliados"}
              </button>
              <button
                type="button"
                onClick={() => setSeleccion(new Set())}
                className="text-xs font-medium text-neutral-500 hover:text-neutral-800"
              >
                Limpiar
              </button>
            </div>
          )}

          {movimientos.length === 0 ? (
            <div className="rounded-xl border border-dashed border-neutral-300 bg-white p-10 text-center text-sm text-neutral-500">
              No hay movimientos en este periodo.
            </div>
          ) : (
            <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-sm">
              <table className="min-w-full text-sm">
                <thead className="bg-neutral-50 text-left text-xs font-semibold uppercase tracking-wide text-neutral-500">
                  <tr>
                    <th className="w-10 px-4 py-3" title="Conciliado contra el estado de cuenta">
                      <input
                        ref={casillaDeTodos}
                        type="checkbox"
                        checked={todosElegidos}
                        onChange={alternarTodos}
                        className="size-4 rounded border-neutral-300"
                        title={todosElegidos ? "Quitar todos" : "Seleccionar todos"}
                        aria-label={todosElegidos ? "Quitar todos" : "Seleccionar todos"}
                      />
                    </th>
                    <th className="px-4 py-3">Fecha</th>
                    <th className="px-4 py-3">Concepto</th>
                    <th className="px-4 py-3">De donde</th>
                    <th className="px-4 py-3 text-right">Entra</th>
                    <th className="px-4 py-3 text-right">Sale</th>
                    <th className="px-4 py-3" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100">
                  {movimientos.map((m) => (
                    <tr key={m.id} className={m.conciliado ? "bg-emerald-50" : undefined}>
                      {/* La barra va siempre, transparente cuando no, para que el renglon no brinque. */}
                      <td
                        className={`border-l-4 px-4 py-3 ${
                          m.conciliado ? "border-emerald-500" : "border-transparent"
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={seleccion.has(m.id)}
                          onChange={() => alternar(m.id)}
                          className="size-4 rounded border-neutral-300"
                          aria-label={`Seleccionar ${m.concepto}`}
                        />
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-neutral-500">{m.fecha}</td>
                      <td className="px-4 py-3">
                        <p className="text-neutral-900">{m.concepto}</p>
                        {(m.nota || m.sucursal) && (
                          <p className="text-xs text-neutral-500">
                            {[m.sucursal, m.nota].filter(Boolean).join(" · ")}
                          </p>
                        )}
                        <p className="text-xs text-neutral-400">{m.quien}</p>
                      </td>
                      <td className="px-4 py-3">
                        <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-[11px] font-medium text-neutral-600">
                          {ORIGEN[m.origen]}
                        </span>
                        {m.conciliado && (
                          <span className="ml-1.5 rounded-full bg-emerald-600 px-2 py-0.5 text-[11px] font-medium text-white">
                            conciliado
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-medium tabular-nums text-emerald-700">
                        {m.entra ? formatMoney(m.monto) : ""}
                      </td>
                      <td className="px-4 py-3 text-right font-medium tabular-nums text-neutral-700">
                        {m.entra ? "" : formatMoney(m.monto)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          disabled={trabajando}
                          onClick={() => quitar(m)}
                          className="text-xs text-neutral-400 transition-colors hover:text-red-600 disabled:opacity-50"
                        >
                          Quitar
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <p className="text-xs text-neutral-500">
            Conciliar es decir &laquo;esto tambien lo dice el banco&raquo;. Lo que queda sin marcar es
            justo lo que hay que investigar: un cargo que nadie capturo, un deposito que no llego.
          </p>
        </>
      )}
    </div>
  );
}

function Tarjeta({ titulo, valor, pie }: { titulo: string; valor: string; pie?: string }) {
  return (
    <div className="rounded-xl border border-neutral-200 bg-white p-4 shadow-sm">
      <p className="text-xs font-medium text-neutral-500">{titulo}</p>
      <p className="mt-1 text-xl font-semibold tracking-tight text-neutral-900 tabular-nums">{valor}</p>
      {pie && <p className="text-xs text-neutral-500">{pie}</p>}
    </div>
  );
}

function Bitacora({ filas }: { filas: BitacoraFila[] }) {
  if (filas.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-neutral-300 bg-white p-10 text-center text-sm text-neutral-500">
        Todavia no hay nada que contar de esta cuenta.
      </div>
    );
  }
  return (
    <ul className="divide-y divide-neutral-100 overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-sm">
      {filas.map((f) => (
        <li key={f.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-3 text-sm">
          <span className="whitespace-nowrap text-xs text-neutral-500">{f.cuando}</span>
          <span className="font-medium text-neutral-800">{f.quien}</span>
          <span className="text-neutral-700">{f.mensaje}</span>
        </li>
      ))}
    </ul>
  );
}

function FormularioMovimiento({ cuentaId, onListo }: { cuentaId: string; onListo: () => void }) {
  const [state, formAction, pending] = useActionState(registrarMovimiento, vacio);
  useEffect(() => {
    if (state.ok) onListo();
  }, [state.ok, onListo]);

  return (
    <form action={formAction} className="space-y-4 rounded-xl border border-neutral-200 bg-white p-5 shadow-sm">
      <input type="hidden" name="accountId" value={cuentaId} />
      <p className="text-sm font-medium text-neutral-800">Capturar movimiento</p>
      <div className="grid gap-4 sm:grid-cols-4">
        <label className="space-y-1">
          <span className="text-sm font-medium text-neutral-700">Que pasa</span>
          <select
            name="direction"
            defaultValue="EGRESO"
            className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm shadow-xs focus:border-neutral-400 focus:outline-none"
          >
            <option value="INGRESO">Entra dinero</option>
            <option value="EGRESO">Sale dinero</option>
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
        <label className="space-y-1">
          <span className="text-sm font-medium text-neutral-700">Concepto</span>
          <input
            name="concept"
            required
            placeholder="Prestamo del dueno, ajuste de arqueo"
            className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm shadow-xs focus:border-neutral-400 focus:outline-none"
          />
        </label>
      </div>
      <label className="block space-y-1">
        <span className="text-sm font-medium text-neutral-700">Nota (opcional)</span>
        <input
          name="note"
          className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm shadow-xs focus:border-neutral-400 focus:outline-none"
        />
      </label>
      <p className="text-xs text-neutral-500">
        Esto es para lo que no tiene documento en la app. Un gasto se captura en Gastos y un pago
        a proveedor en Pagos, eligiendo ahi la cuenta: asi el egreso sale solo y queda ligado a su
        comprobante.
      </p>
      {state.error && <p className="text-sm text-red-600">{state.error}</p>}
      <div className="flex gap-3">
        <button
          type="submit"
          disabled={pending}
          className="rounded-md bg-neutral-900 px-3.5 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-neutral-800 disabled:opacity-50"
        >
          {pending ? "Guardando..." : "Guardar movimiento"}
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
 * Poner el saldo real.
 *
 * Se ensena el saldo del sistema arriba del campo, no por adorno: la cifra que alguien escriba
 * aqui genera un movimiento de dinero, y escribirla sin ver contra que se compara es la forma
 * mas facil de capturar un ajuste de mas.
 */
function FormularioSaldoReal({
  cuentaId,
  saldoActual,
  onListo,
}: {
  cuentaId: string;
  saldoActual: number;
  onListo: () => void;
}) {
  const [state, formAction, pending] = useActionState(ponerSaldoReal, vacio);
  const [escrito, setEscrito] = useState("");
  const hoy = todayDateInputValue();
  const [dia, setDia] = useState(hoy);

  useEffect(() => {
    if (state.ok) onListo();
  }, [state.ok, onListo]);

  // La diferencia en vivo, para que nadie tenga que confiar en que la cuenta salio bien.
  //
  // Solo se ensena cuando el dia es hoy: `saldoActual` es el saldo de hoy, y contra otro dia
  // la resta daria un numero que no es el que va a guardar el servidor. Mas vale no ensenar
  // nada que ensenar una cifra que luego cambia sola.
  const real = Number(escrito);
  const hayNumero = escrito.trim() !== "" && Number.isFinite(real);
  const esHoy = dia === hoy;
  const diferencia = hayNumero && esHoy ? Math.round((real - saldoActual) * 100) / 100 : null;

  return (
    <form action={formAction} className="space-y-4 rounded-xl border border-neutral-200 bg-white p-5 shadow-sm">
      <input type="hidden" name="accountId" value={cuentaId} />
      <div>
        <p className="text-sm font-medium text-neutral-800">Poner el saldo real</p>
        <p className="mt-1 text-sm text-neutral-500">
          El sistema dice que hoy hay <b className="tabular-nums">{formatMoney(saldoActual)}</b>.
          Escribe cuanto hay de verdad y se guarda la diferencia como un ajuste.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <label className="space-y-1">
          <span className="text-sm font-medium text-neutral-700">Cuanto hay de verdad</span>
          <input
            name="saldoReal"
            type="number"
            step="0.01"
            required
            value={escrito}
            onChange={(e) => setEscrito(e.target.value)}
            className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm tabular-nums shadow-xs focus:border-neutral-400 focus:outline-none"
          />
        </label>
        <label className="space-y-1">
          <span className="text-sm font-medium text-neutral-700">A que dia</span>
          <input
            name="date"
            type="date"
            required
            value={dia}
            max={hoy}
            onChange={(e) => setDia(e.target.value)}
            className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm shadow-xs focus:border-neutral-400 focus:outline-none"
          />
        </label>
        <label className="space-y-1">
          <span className="text-sm font-medium text-neutral-700">Por que no cuadraba</span>
          <input
            name="motivo"
            required
            placeholder="Arqueo del lunes, faltante de caja"
            className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm shadow-xs focus:border-neutral-400 focus:outline-none"
          />
        </label>
      </div>

      {!esHoy && (
        <p className="text-sm text-neutral-600">
          La diferencia se va a medir contra el saldo de ese dia, no contra el de hoy. Lo que se
          haya movido despues sigue contando igual.
        </p>
      )}

      {diferencia !== null && (
        <p className="text-sm text-neutral-600">
          {diferencia === 0 ? (
            "Coincide con lo que dice el sistema: no se va a guardar nada."
          ) : (
            <>
              Se va a guardar un ajuste de{" "}
              <b className={`tabular-nums ${diferencia > 0 ? "text-emerald-700" : "text-red-600"}`}>
                {formatMoney(Math.abs(diferencia))}
              </b>{" "}
              {diferencia > 0 ? "a favor: sobraba dinero." : "en contra: faltaba dinero."}
            </>
          )}
        </p>
      )}

      <p className="text-xs text-neutral-500">
        El saldo inicial de la cuenta no se toca: queda un movimiento con tu nombre, la hora y el
        motivo, y sale en el Flujo de efectivo en el renglon de ajustes, aparte de las ventas y
        los gastos.
      </p>

      {state.error && <p className="text-sm text-red-600">{state.error}</p>}
      <div className="flex gap-3">
        <button
          type="submit"
          disabled={pending || diferencia === 0 || !hayNumero}
          className="rounded-md bg-neutral-900 px-3.5 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-neutral-800 disabled:opacity-50"
        >
          {pending ? "Guardando..." : "Guardar ajuste"}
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
