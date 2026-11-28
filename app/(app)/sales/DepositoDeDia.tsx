"use client";

import { useActionState, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { formatMoney } from "@/lib/format";
import { TOLERANCIA_DEPOSITO } from "@/lib/cuentas/reglas";
import { borrarDeposito, depositarVentaDelDia, type DepositoState } from "./deposito-actions";

export type CuentaParaDeposito = { id: string; nombre: string; tipo: "EFECTIVO" | "BANCO" };
export type TipoDeGasto = { id: string; nombre: string };
export type DepositoDelDia = {
  ventaTotal: number;
  comision: number;
  destinos: { cuenta: string; monto: number }[];
  quien: string;
};

const vacio: DepositoState = {};

/**
 * Mandar la venta de un dia a las cuentas, desde la misma tabla donde se ve la venta.
 *
 * La regla de la casa otra vez: lo repartido tiene que dar la venta del dia. Lo que esta
 * pantalla agrega es poder verlo mientras se teclea, para que nadie mande un reparto que el
 * servidor va a rechazar.
 */
export default function DepositoDeDia({
  dateKey,
  dateLabel,
  ventaDelDia,
  deposito,
  cuentas,
  tiposDeGasto,
}: {
  dateKey: string;
  dateLabel: string;
  ventaDelDia: number;
  deposito: DepositoDelDia | null;
  cuentas: CuentaParaDeposito[];
  tiposDeGasto: TipoDeGasto[];
}) {
  const router = useRouter();
  const [abierto, setAbierto] = useState(false);
  const [quitando, startQuitar] = useTransition();
  const [error, setError] = useState<string | null>(null);

  if (deposito) {
    const resumen = deposito.destinos
      .map((d) => `${d.cuenta} ${formatMoney(d.monto)}`)
      .join(" · ");
    return (
      <div className="flex flex-col items-end gap-0.5 text-right">
        <span className="text-xs font-medium text-emerald-700">{resumen}</span>
        {deposito.comision > 0 && (
          <span className="text-[11px] text-neutral-500">
            comision {formatMoney(deposito.comision)}
          </span>
        )}
        <button
          type="button"
          disabled={quitando}
          onClick={() => {
            const aviso =
              `Vas a deshacer el deposito del ${dateLabel} (${formatMoney(deposito.ventaTotal)}).\n\n` +
              "Se quitan los ingresos de las cuentas" +
              (deposito.comision > 0 ? " y el gasto de la comision" : "") +
              ", y ese dia vuelve a quedar abierto para editarse.\n\n¿Lo deshago?";
            if (!confirm(aviso)) return;
            setError(null);
            const datos = new FormData();
            datos.set("dateKey", dateKey);
            startQuitar(async () => {
              try {
                await borrarDeposito(datos);
                router.refresh();
              } catch (e) {
                setError(e instanceof Error ? e.message : "No se pudo deshacer el deposito.");
              }
            });
          }}
          className="text-xs text-neutral-400 transition-colors hover:text-red-600 disabled:opacity-50"
        >
          {quitando ? "Quitando..." : "Deshacer"}
        </button>
        {error && <span className="text-xs text-red-600">{error}</span>}
      </div>
    );
  }

  if (cuentas.length === 0) {
    return (
      <span className="text-xs text-neutral-400" title="Da de alta una cuenta en el modulo de Cuentas">
        sin cuentas
      </span>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setAbierto(true)}
        className="rounded-md border border-neutral-200 bg-white px-2.5 py-1 text-xs font-medium text-neutral-700 shadow-xs transition-colors hover:border-neutral-300 hover:bg-neutral-50"
      >
        Mandar a cuentas
      </button>
      {abierto && (
        <Dialogo
          dateKey={dateKey}
          dateLabel={dateLabel}
          ventaDelDia={ventaDelDia}
          cuentas={cuentas}
          tiposDeGasto={tiposDeGasto}
          onCerrar={() => setAbierto(false)}
        />
      )}
    </>
  );
}

type Renglon = { id: string; accountId: string; monto: string };

function Dialogo({
  dateKey,
  dateLabel,
  ventaDelDia,
  cuentas,
  tiposDeGasto,
  onCerrar,
}: {
  dateKey: string;
  dateLabel: string;
  ventaDelDia: number;
  cuentas: CuentaParaDeposito[];
  tiposDeGasto: TipoDeGasto[];
  onCerrar: () => void;
}) {
  const router = useRouter();
  const [state, formAction, pending] = useActionState(depositarVentaDelDia, vacio);
  // El primer renglon arranca con la venta completa en la primera cuenta: el caso mas comun es
  // que todo se haya ido a un solo lado, y partirlo es un clic mas, no el camino obligado.
  const [renglones, setRenglones] = useState<Renglon[]>([
    { id: "r0", accountId: cuentas[0]?.id ?? "", monto: ventaDelDia.toFixed(2) },
  ]);
  const [comision, setComision] = useState("");
  const [tipoComision, setTipoComision] = useState("");

  useEffect(() => {
    if (state.ok) {
      router.refresh();
      onCerrar();
    }
  }, [state.ok, router, onCerrar]);

  const repartido = renglones.reduce((suma, r) => suma + (Number(r.monto) || 0), 0);
  const comisionNum = Number(comision) || 0;
  const falta = ventaDelDia - repartido - comisionNum;
  const cuadra = Math.abs(falta) <= TOLERANCIA_DEPOSITO;
  const faltaTipo = comisionNum > 0 && !tipoComision;

  function cambiar(id: string, campo: "accountId" | "monto", valor: string) {
    setRenglones((previos) => previos.map((r) => (r.id === id ? { ...r, [campo]: valor } : r)));
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-neutral-900/40 p-4 sm:p-8">
      <form
        action={formAction}
        className="w-full max-w-xl space-y-4 rounded-xl border border-neutral-200 bg-white p-6 shadow-lg"
      >
        <input type="hidden" name="dateKey" value={dateKey} />
        <input
          type="hidden"
          name="renglones"
          value={JSON.stringify(renglones.map((r) => ({ accountId: r.accountId, monto: r.monto })))}
        />
        <input type="hidden" name="comision" value={comision || "0"} />
        <input type="hidden" name="comisionCategoriaId" value={tipoComision} />

        <div>
          <h2 className="text-lg font-semibold tracking-tight text-neutral-900">
            Venta del {dateLabel}
          </h2>
          <p className="mt-1 text-sm text-neutral-500">
            Entraron <strong>{formatMoney(ventaDelDia)}</strong>. Reparte a que cuentas se fueron.
          </p>
        </div>

        <div className="space-y-2">
          {renglones.map((r) => (
            <div key={r.id} className="flex gap-2">
              <select
                value={r.accountId}
                onChange={(e) => cambiar(r.id, "accountId", e.target.value)}
                className="min-w-0 flex-1 rounded-md border border-neutral-200 px-3 py-2 text-sm shadow-xs focus:border-neutral-400 focus:outline-none"
              >
                <option value="">Elige una cuenta...</option>
                {cuentas.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nombre}
                  </option>
                ))}
              </select>
              <input
                type="number"
                step="0.01"
                min="0"
                value={r.monto}
                onChange={(e) => cambiar(r.id, "monto", e.target.value)}
                className="w-36 rounded-md border border-neutral-200 px-3 py-2 text-sm tabular-nums shadow-xs focus:border-neutral-400 focus:outline-none"
              />
              {renglones.length > 1 && (
                <button
                  type="button"
                  onClick={() => setRenglones((p) => p.filter((x) => x.id !== r.id))}
                  className="px-2 text-sm text-neutral-400 transition-colors hover:text-red-600"
                  aria-label="Quitar renglon"
                >
                  ×
                </button>
              )}
            </div>
          ))}
          <button
            type="button"
            onClick={() =>
              setRenglones((p) => [
                ...p,
                { id: `r${Date.now()}`, accountId: "", monto: Math.max(falta, 0).toFixed(2) },
              ])
            }
            className="text-xs font-medium text-brand-600 hover:underline"
          >
            + Otra cuenta
          </button>
        </div>

        <div className="space-y-2 rounded-lg border border-neutral-200 bg-neutral-50 p-3">
          <div className="flex items-center gap-2">
            <label className="flex-1 text-sm text-neutral-700">
              Comision que se quedo la terminal
              <span className="block text-xs text-neutral-500">
                Lo que el banco descuenta y por eso nunca llega a la cuenta.
              </span>
            </label>
            <input
              type="number"
              step="0.01"
              min="0"
              value={comision}
              onChange={(e) => setComision(e.target.value)}
              placeholder="0.00"
              className="w-32 rounded-md border border-neutral-200 px-3 py-2 text-sm tabular-nums shadow-xs focus:border-neutral-400 focus:outline-none"
            />
          </div>
          {comisionNum > 0 && (
            <label className="block space-y-1">
              <span className="text-xs font-medium text-neutral-700">
                En que tipo de gasto entra esa comision
              </span>
              <select
                value={tipoComision}
                onChange={(e) => setTipoComision(e.target.value)}
                className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm shadow-xs focus:border-neutral-400 focus:outline-none"
              >
                <option value="">Elige...</option>
                {tiposDeGasto.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.nombre}
                  </option>
                ))}
              </select>
              <span className="block text-xs text-neutral-500">
                Se registra como gasto de ese dia. Si no, ese dinero se pierde del Estado de
                Resultados.
              </span>
            </label>
          )}
        </div>

        <div
          className={`rounded-lg border p-3 text-sm ${
            cuadra
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-amber-300 bg-amber-50 text-amber-900"
          }`}
        >
          {cuadra ? (
            <p className="font-medium">Cuadra con la venta del dia.</p>
          ) : (
            <p className="font-medium">
              {falta > 0
                ? `Faltan ${formatMoney(falta)} por repartir.`
                : `Sobran ${formatMoney(Math.abs(falta))}: estas mandando mas de lo que se vendio.`}
            </p>
          )}
        </div>

        {state.error && <p className="text-sm text-red-600">{state.error}</p>}

        <div className="flex justify-end gap-3">
          <button
            type="button"
            onClick={onCerrar}
            className="rounded-md border border-neutral-200 bg-white px-3.5 py-2 text-sm font-medium text-neutral-700 shadow-xs hover:bg-neutral-50"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={pending || !cuadra || faltaTipo}
            className="rounded-md bg-neutral-900 px-3.5 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-neutral-800 disabled:opacity-50"
          >
            {pending ? "Mandando..." : "Mandar a las cuentas"}
          </button>
        </div>
        <p className="text-xs text-neutral-500">
          En cuanto se mande, la venta de este dia queda cerrada: no se puede editar ni borrar
          hasta que alguien deshaga el deposito.
        </p>
      </form>
    </div>
  );
}
