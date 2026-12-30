"use client";

import { Fragment, useActionState, useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import SearchableSelect from "../../_components/SearchableSelect";
import {
  addFolioPayment,
  settleFolios,
  resetFolios,
  deleteAdvancePayment,
  crearAnticipo,
} from "./actions";
import { PAGAR_CON_ANTICIPO } from "@/lib/payments/origen-del-pago";
import { claveDeFolio } from "@/lib/payments/documentos";

export type DocumentoRow = {
  /** Clave del documento ("f:12" una compra, "g:<id>" un gasto). Ver lib/payments/documentos. */
  docKey: string;
  kind: "folio" | "gasto";
  /** Lo que se pago, solo en los gastos: renta, nomina, garrafones. Null en una compra. */
  concepto: string | null;
  /** Null en un gasto: no pasa por el flujo de compras y por eso no tiene consecutivo. */
  folio: number | null;
  folioLabel: string;
  /** Folio de la factura del proveedor: el numero que viene en el papel. */
  invoiceFolio: string | null;
  dateLabel: string;
  dateValue: number;
  /** Lo que queda por pagar: la factura menos lo que una nota de credito ya acredito. */
  total: number;
  /** Lo que una nota de credito le bajo a este folio. 0 cuando no hay ninguna. */
  acreditado: number;
  abonado: number;
  isPaid: boolean;
  paidDateLabel: string | null;
  /** Con que cuenta se pago. Null cuando el pago se registro sin decir de donde salio. */
  cuentaLabel: string | null;
  /** Vencimiento segun los dias de credito del proveedor. Null si no tiene credito configurado. */
  dueDateLabel: string | null;
  dueLabel: string | null;
  dueState: "vigente" | "hoy" | "vencido" | null;
};

export type OrphanedFolioRow = {
  folio: number;
  folioLabel: string;
  amount: number;
  paidDateLabel: string | null;
};

function todayInputValue(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * "Pagado, pero sin decir de donde salio el dinero."
 *
 * Es una opcion legitima -no todo pago sale de una cuenta capturada aqui- pero tiene que
 * elegirse a proposito. Antes era el valor por omision del selector, asi que la mayoria de los
 * pagos se registraban sin su salida y la cuenta del banco nunca cuadraba. Ahora el selector
 * arranca vacio y esto es una opcion mas, no lo que pasa cuando nadie eligio nada.
 */
const SIN_CUENTA = "sin-cuenta";

/** Lo que viaja al servidor: vacio es "sin cuenta", porque alla el campo es opcional. */
function cuentaQueSeManda(id: string): string {
  return id === SIN_CUENTA ? "" : id;
}

function money(n: number): string {
  return `$${n.toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

const abonoInitialState: { error?: string } = {};

function AbonoForm({
  supplierId,
  doc,
  remaining,
  onDone,
  cuentas,
  cuentaId,
  fechaDePago,
  saldoAFavor,
}: {
  supplierId: string;
  doc: string;
  remaining: number;
  onDone: () => void;
  cuentas: { id: string; name: string }[];
  cuentaId: string;
  fechaDePago: string;
  saldoAFavor: number;
}) {
  const [state, formAction, pending] = useActionState(addFolioPayment, abonoInitialState);
  // Arranca con lo que se eligio arriba, pero se puede cambiar para este abono en particular.
  const [cuentaDelAbono, setCuentaDelAbono] = useState(cuentaId);

  useEffect(() => {
    if (state === abonoInitialState) return;
    if (!state.error) onDone();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  return (
    <tr className="border-t border-neutral-100 bg-neutral-50">
      <td colSpan={10} className="px-4 py-3">
        <form action={formAction} className="flex flex-wrap items-end gap-3">
          <input type="hidden" name="supplierId" value={supplierId} />
          <input type="hidden" name="doc" value={doc} />
          <div className="space-y-1">
            <label className="text-xs font-medium text-neutral-500">Monto del abono</label>
            <div className="relative">
              <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-sm text-neutral-400">
                $
              </span>
              <input
                name="amount"
                type="number"
                step="any"
                min="0"
                max={remaining}
                required
                defaultValue={remaining.toFixed(2)}
                className="w-28 rounded-md border border-neutral-200 py-2 pl-5 pr-2 text-sm"
              />
            </div>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-neutral-500">Fecha</label>
            <input
              name="paidDate"
              type="date"
              required
              defaultValue={fechaDePago}
              className="rounded-md border border-neutral-200 px-3 py-2 text-sm"
            />
          </div>
          {(cuentas.length > 0 || saldoAFavor > 0) && (
            <div className="space-y-1">
              <label className="text-xs font-medium text-neutral-500">Con que cuenta</label>
              {/* El id de la cuenta se manda por aparte: el selector guarda tambien la opcion
                  de no registrar la salida, y esa viaja como vacio. */}
              <input type="hidden" name="accountId" value={cuentaQueSeManda(cuentaDelAbono)} />
              <select
                required
                value={cuentaDelAbono}
                onChange={(e) => setCuentaDelAbono(e.target.value)}
                className="rounded-md border border-neutral-200 px-3 py-2 text-sm"
              >
                <option value="">Elige la cuenta...</option>
                {saldoAFavor > 0 && (
                  <option value={PAGAR_CON_ANTICIPO}>
                    Saldo a favor ({money(saldoAFavor)} disponible)
                  </option>
                )}
                {cuentas.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
                <option value={SIN_CUENTA}>Sin registrar la salida</option>
              </select>
            </div>
          )}
          <p className="text-xs text-neutral-500">Saldo pendiente de este documento: {money(remaining)}</p>
          <button
            type="submit"
            disabled={pending}
            className="rounded-md bg-neutral-900 px-3.5 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-neutral-800 disabled:opacity-50"
          >
            {pending ? "Guardando..." : "Guardar abono"}
          </button>
          <button type="button" onClick={onDone} className="text-sm text-neutral-500 hover:underline">
            Cancelar
          </button>
          {state?.error && <p className="w-full text-sm text-red-600">{state.error}</p>}
        </form>
      </td>
    </tr>
  );
}

function FolioPaymentRow({
  supplierId,
  row,
  checked,
  onToggleChecked,
  cuentas,
  cuentaId,
  fechaDePago,
  saldoAFavor,
  faltaDecidirCuenta,
  avisarError,
}: {
  supplierId: string;
  row: DocumentoRow;
  checked: boolean;
  onToggleChecked: (checked: boolean) => void;
  cuentas: { id: string; name: string }[];
  cuentaId: string;
  fechaDePago: string;
  saldoAFavor: number;
  /** Avisa y devuelve true cuando todavia no se ha dicho de donde sale el dinero. */
  faltaDecidirCuenta: () => boolean;
  /** Para pintar arriba lo que la accion no pudo hacer, en vez de tronar la pantalla. */
  avisarError: (mensaje: string) => void;
}) {
  const [pending, startTransition] = useTransition();
  const [showAbonoForm, setShowAbonoForm] = useState(false);
  const remaining = Math.max(row.total - row.abonado, 0);

  /**
   * Borra TODO lo abonado a este documento.
   *
   * Existe porque la palomita de "Pagado" solo se prende cuando el documento quedo cubierto por
   * completo, asi que un abono parcial la dejaba apagada --y apagada no hay nada que apagar--.
   * Quien se equivocaba al abonar se quedaba sin forma de deshacerlo, y el unico boton a la
   * vista hacia lo contrario: prenderla liquida el resto.
   */
  function quitarAbonos() {
    const aviso =
      `Quitar lo abonado a ${row.invoiceFolio || row.folioLabel}?\n\n` +
      `Se borran ${money(row.abonado)} de ${money(row.total)}: el documento vuelve a quedar ` +
      `debiendose completo.\n\n` +
      `Si el pago salio de una cuenta, su egreso tambien se quita.`;
    if (!window.confirm(aviso)) return;
    startTransition(async () => {
      const formData = new FormData();
      formData.set("supplierId", supplierId);
      formData.set("docs", row.docKey);
      const { error } = await resetFolios(formData);
      if (error) avisarError(error);
    });
  }

  function togglePagado(checked: boolean) {
    // Quitar un pago no necesita cuenta; ponerlo si, aunque sea para decir que no se registra.
    if (checked && faltaDecidirCuenta()) return;
    startTransition(async () => {
      const formData = new FormData();
      formData.set("supplierId", supplierId);
      formData.set("docs", row.docKey);
      let resultado: { error?: string };
      if (checked) {
        formData.set("paidDate", fechaDePago);
        formData.set("accountId", cuentaQueSeManda(cuentaId));
        resultado = await settleFolios(formData);
      } else {
        resultado = await resetFolios(formData);
      }
      if (resultado.error) avisarError(resultado.error);
    });
  }

  return (
    <Fragment>
      <tr className="border-t border-neutral-100 transition-colors hover:bg-neutral-50">
        <td className="px-4 py-3 text-center">
          <input
            type="checkbox"
            checked={checked}
            onChange={(e) => onToggleChecked(e.target.checked)}
            className="h-4 w-4 rounded border-neutral-300"
          />
        </td>
        <td className="px-4 py-3">
          {row.invoiceFolio && row.invoiceFolio !== row.folioLabel ? (
            <>
              <span className="font-medium text-neutral-900">{row.invoiceFolio}</span>
              <span className="mt-0.5 block text-xs text-neutral-400">{row.folioLabel}</span>
            </>
          ) : (
            <span className="font-medium text-neutral-900">{row.folioLabel}</span>
          )}
          {/* Sin esto, una renta y una factura se ven igual y no se entiende por que una no
              tiene consecutivo. */}
          {row.kind === "gasto" && (
            <span className="mt-1 inline-block rounded bg-neutral-100 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-neutral-500">
              Gasto
            </span>
          )}
        </td>
        <td className="px-4 py-3 text-neutral-500">{row.dateLabel}</td>
        <td className="px-4 py-3 text-right">
          {money(row.total)}
          {/* Si una nota de credito le bajo el total, se dice: si no, el renglon ensenia una
              cifra distinta a la de la factura y parece un error de captura. */}
          {row.acreditado > 0 && (
            <span className="block text-xs text-rose-600">
              nota de credito -{money(row.acreditado)}
            </span>
          )}
        </td>
        <td className="px-4 py-3 text-right text-neutral-500">
          {row.abonado > 0 ? (
            <>
              <span>{`${money(row.abonado)} de ${money(row.total)}`}</span>
              {/* Solo en el abono parcial: cuando ya esta pagado del todo, la palomita de
                  "Pagado" es la que lo deshace y dos botones para lo mismo confunden. */}
              {!row.isPaid && (
                <button
                  type="button"
                  onClick={quitarAbonos}
                  disabled={pending}
                  className="mt-0.5 block w-full text-right text-xs text-neutral-400 transition-colors hover:text-red-600 disabled:opacity-40"
                >
                  Quitar lo abonado
                </button>
              )}
            </>
          ) : (
            "-"
          )}
        </td>
        <td className="px-4 py-3">
          {row.dueDateLabel ? (
            <>
              <span className="text-neutral-600">{row.dueDateLabel}</span>
              <span
                className={
                  row.dueState === "vencido"
                    ? "mt-0.5 block text-xs font-medium text-red-600"
                    : row.dueState === "hoy"
                      ? "mt-0.5 block text-xs font-medium text-amber-600"
                      : "mt-0.5 block text-xs text-neutral-500"
                }
              >
                {row.dueLabel}
              </span>
            </>
          ) : (
            <span className="text-neutral-400">-</span>
          )}
        </td>
        <td className="px-4 py-3 text-neutral-500">{row.paidDateLabel ?? "-"}</td>
        {/* De donde salio el dinero. "Sin cuenta" no es un error: el pago quedo registrado,
            solo que sin su salida, asi que no hay que buscarlo en ninguna cuenta. */}
        <td className="px-4 py-3">
          {row.cuentaLabel ? (
            <span className="text-neutral-600">{row.cuentaLabel}</span>
          ) : row.abonado > 0 ? (
            <span className="text-xs text-neutral-400">Sin cuenta</span>
          ) : (
            <span className="text-neutral-400">-</span>
          )}
        </td>
        <td className="px-4 py-3 text-center">
          <label className="inline-flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={row.isPaid}
              disabled={pending}
              onChange={(e) => togglePagado(e.target.checked)}
              className="h-4 w-4 rounded border-neutral-300"
            />
            <span className="text-xs text-neutral-500">Pagado</span>
          </label>
        </td>
        <td className="px-4 py-3 text-center">
          {!row.isPaid && (
            <label className="inline-flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={showAbonoForm}
                onChange={(e) => setShowAbonoForm(e.target.checked)}
                className="h-4 w-4 rounded border-neutral-300"
              />
              <span className="text-xs text-neutral-500">Abonar</span>
            </label>
          )}
        </td>
      </tr>
      {showAbonoForm && (
        <AbonoForm
          supplierId={supplierId}
          doc={row.docKey}
          remaining={remaining}
          onDone={() => setShowAbonoForm(false)}
          cuentas={cuentas}
          cuentaId={cuentaId}
          fechaDePago={fechaDePago}
          saldoAFavor={saldoAFavor}
        />
      )}
    </Fragment>
  );
}

export type AnticipoFila = {
  id: string;
  fechaLabel: string;
  monto: number;
  aplicado: number;
  disponible: number;
  nota: string | null;
  cuentaLabel: string | null;
};

export default function SupplierPaymentsManager({
  supplier,
  allSuppliers,
  documentos,
  orphanedFolioRows,
  anticipos,
  saldoAFavor,
  totalPurchased,
  totalPaid,
  balance,
  cuentas,
  hoy,
}: {
  supplier: { id: string; name: string };
  allSuppliers: { id: string; name: string }[];
  documentos: DocumentoRow[];
  orphanedFolioRows: OrphanedFolioRow[];
  anticipos: AnticipoFila[];
  /** Lo que queda de los anticipos sin repartir: con lo que se puede pagar sin sacar dinero. */
  saldoAFavor: number;
  totalPurchased: number;
  totalPaid: number;
  balance: number;
  /** Cuentas de donde puede salir el dinero. Vacio para quien no tiene el panel de Cuentas. */
  cuentas: { id: string; name: string }[];
  /** El dia de hoy ya formateado en el servidor, para no desacomodar la primera pintada. */
  hoy: string;
}) {
  const router = useRouter();
  const [folioSearch, setFolioSearch] = useState("");
  // Un solo lugar para los errores de pagar, quitar el pago y borrar un abono. Antes estas tres
  // acciones reventaban y la pantalla se iba a "This page couldn't load", que no le dice nada a
  // nadie: el caso real es un egreso ya conciliado que no se puede deshacer.
  const [aviso, setAviso] = useState<string | null>(null);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [onlyUnpaid, setOnlyUnpaid] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkPending, startBulkTransition] = useTransition();
  // Con que cuenta se esta pagando en esta sesion de la pantalla. Se elige una vez arriba y
  // vale para todo lo que se marque abajo: nadie quiere escogerla factura por factura.
  // Arranca vacio a proposito: vacio significa "todavia no lo has dicho", no "sin cuenta".
  const [cuentaId, setCuentaId] = useState("");
  // Con que fecha se registran los pagos que se marquen abajo. Antes era siempre hoy, lo que
  // obligaba a capturar el mismo dia o a quedarse con una fecha falsa en el movimiento de la
  // cuenta; la conciliacion contra el banco se hace por fecha, asi que esa mentira estorbaba.
  const [fechaDePago, setFechaDePago] = useState(todayInputValue());
  const [faltaCuenta, setFaltaCuenta] = useState(false);
  const selectorDeCuenta = useRef<HTMLSelectElement>(null);

  /**
   * El candado de la cuenta: no se marca nada como pagado sin haber dicho de donde sale.
   *
   * Solo aplica cuando hay cuentas que elegir. Quien no tiene el panel de Cuentas no las ve
   * siquiera, y bloquearle el pago seria dejarlo sin poder trabajar por un permiso que no tiene.
   */
  function faltaDecidirCuenta(): boolean {
    if (cuentas.length === 0 || cuentaId !== "") {
      setFaltaCuenta(false);
      return false;
    }
    setFaltaCuenta(true);
    selectorDeCuenta.current?.focus();
    selectorDeCuenta.current?.scrollIntoView({ block: "center", behavior: "smooth" });
    return true;
  }

  const fromValue = dateFrom ? new Date(`${dateFrom}T00:00:00.000Z`).getTime() : null;
  const toValue = dateTo ? new Date(`${dateTo}T23:59:59.999Z`).getTime() : null;
  const folioQuery = folioSearch.trim().toLowerCase();

  const filteredRows = useMemo(() => {
    return documentos.filter((row) => {
      if (fromValue !== null && row.dateValue < fromValue) return false;
      if (toValue !== null && row.dateValue > toValue) return false;
      // La busqueda cubre el folio de la factura y el consecutivo del sistema: el usuario
      // teclea lo que trae en el papel sin saber cual es cual.
      const coincide =
        row.folioLabel.toLowerCase().includes(folioQuery) ||
        (row.concepto?.toLowerCase().includes(folioQuery) ?? false) ||
        (row.folio !== null && String(row.folio).includes(folioQuery)) ||
        (row.invoiceFolio?.toLowerCase().includes(folioQuery) ?? false);
      if (folioQuery && !coincide) {
        return false;
      }
      if (onlyUnpaid && row.isPaid) return false;
      return true;
    });
  }, [documentos, fromValue, toValue, folioQuery, onlyUnpaid]);

  const hayFiltro = Boolean(folioQuery || dateFrom || dateTo || onlyUnpaid);

  // Las tarjetas siguen a lo que esta en pantalla. El total global se deja a la vista cuando hay
  // un filtro puesto: el saldo del proveedor es una deuda real y no debe parecer menor solo
  // porque se acoto el periodo.
  const totales = useMemo(() => {
    const comprado = filteredRows.reduce((sum, row) => sum + row.total, 0);
    const pagado = filteredRows.reduce((sum, row) => sum + row.abonado, 0);
    return { comprado, pagado, saldo: comprado - pagado };
  }, [filteredRows]);

  const allFilteredSelected = filteredRows.length > 0 && filteredRows.every((row) => selected.has(row.docKey));

  function toggleSelectAll() {
    if (allFilteredSelected) {
      setSelected(new Set());
    } else {
      setSelected(new Set(filteredRows.map((row) => row.docKey)));
    }
  }

  function toggleRow(docKey: string, checked: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (checked) next.add(docKey);
      else next.delete(docKey);
      return next;
    });
  }

  const selectedRows = documentos.filter((row) => selected.has(row.docKey));

  function bulkPay() {
    const docs = selectedRows.map((row) => row.docKey);
    if (docs.length === 0) return;
    if (faltaDecidirCuenta()) return;
    startBulkTransition(async () => {
      const formData = new FormData();
      formData.set("supplierId", supplier.id);
      formData.set("docs", docs.join(","));
      formData.set("paidDate", fechaDePago);
      formData.set("accountId", cuentaQueSeManda(cuentaId));
      const { error } = await settleFolios(formData);
      if (error) return setAviso(error);
      setSelected(new Set());
    });
  }

  function bulkUnpay() {
    const docs = selectedRows.map((row) => row.docKey);
    if (docs.length === 0) return;
    startBulkTransition(async () => {
      const formData = new FormData();
      formData.set("supplierId", supplier.id);
      formData.set("docs", docs.join(","));
      const { error } = await resetFolios(formData);
      if (error) return setAviso(error);
      setSelected(new Set());
    });
  }

  return (
    <div className="space-y-6">
      {aviso && (
        <div className="flex items-start justify-between gap-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3">
          <p className="text-sm text-red-700">{aviso}</p>
          <button
            type="button"
            onClick={() => setAviso(null)}
            className="text-sm text-red-500 hover:underline"
          >
            Cerrar
          </button>
        </div>
      )}
      <div className="flex items-center justify-between gap-4">
        <div className="max-w-sm flex-1">
          <label className="text-xs font-medium text-neutral-500">Proveedor</label>
          <SearchableSelect
            name="supplierId"
            options={allSuppliers.map((s) => ({ id: s.id, label: s.name }))}
            value={supplier.id}
            onChange={(id) => {
              if (id) router.push(`/payments/${id}`);
            }}
            placeholder="Buscar proveedor..."
          />
        </div>
        <Link href="/payments" className="text-sm text-neutral-500 hover:underline">
          ← Todos los proveedores
        </Link>
      </div>

      <div className="grid grid-cols-3 gap-4">
        <div className="rounded-xl border border-neutral-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-medium text-neutral-500">
            {hayFiltro ? "Cargado en lo filtrado" : "Total cargado"}
          </p>
          <p className="mt-1 text-xl font-semibold text-neutral-900">
            {money(hayFiltro ? totales.comprado : totalPurchased)}
          </p>
          {hayFiltro && (
            <p className="mt-0.5 text-xs text-neutral-400">Historico {money(totalPurchased)}</p>
          )}
        </div>
        <div className="rounded-xl border border-neutral-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-medium text-neutral-500">
            {hayFiltro ? "Abonado a lo filtrado" : "Total pagado"}
          </p>
          <p className="mt-1 text-xl font-semibold text-neutral-900">
            {money(hayFiltro ? totales.pagado : totalPaid)}
          </p>
          {hayFiltro && <p className="mt-0.5 text-xs text-neutral-400">Historico {money(totalPaid)}</p>}
        </div>
        <div className="rounded-xl border border-neutral-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-medium text-neutral-500">
            {hayFiltro ? "Pendiente de lo filtrado" : "Saldo al proveedor"}
          </p>
          <p
            className={`mt-1 text-xl font-semibold ${
              (hayFiltro ? totales.saldo : balance) > 0.005 ? "text-red-600" : "text-green-700"
            }`}
          >
            {money(hayFiltro ? totales.saldo : balance)}
          </p>
          {hayFiltro && (
            <p className="mt-0.5 text-xs text-neutral-400">Saldo total {money(balance)}</p>
          )}
        </div>
      </div>

      <div className="space-y-3">
        <h2 className="text-lg font-semibold text-neutral-900">Folios de {supplier.name}</h2>
        <div className="flex flex-wrap items-end gap-3">
          <input
            type="text"
            value={folioSearch}
            onChange={(e) => setFolioSearch(e.target.value)}
            placeholder="Buscar factura, folio o concepto..."
            className="w-full max-w-[10rem] rounded-md border border-neutral-200 px-3 py-2 text-sm"
          />
          <div className="space-y-1">
            <label htmlFor="dateFrom" className="text-xs font-medium text-neutral-500">
              Desde
            </label>
            <input
              id="dateFrom"
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="rounded-md border border-neutral-200 px-3 py-2 text-sm"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="dateTo" className="text-xs font-medium text-neutral-500">
              Hasta
            </label>
            <input
              id="dateTo"
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="rounded-md border border-neutral-200 px-3 py-2 text-sm"
            />
          </div>
          {(dateFrom || dateTo) && (
            <button
              type="button"
              onClick={() => {
                setDateFrom("");
                setDateTo("");
              }}
              className="text-sm text-neutral-500 hover:underline"
            >
              Limpiar fechas
            </button>
          )}
          <label className="flex items-center gap-1.5 text-sm text-neutral-700">
            <input
              type="checkbox"
              checked={onlyUnpaid}
              onChange={(e) => setOnlyUnpaid(e.target.checked)}
              className="h-4 w-4 rounded border-neutral-300"
            />
            Solo pendientes de pago
          </label>
          <button
            type="button"
            onClick={toggleSelectAll}
            disabled={filteredRows.length === 0}
            className="ml-auto rounded-md border border-neutral-200 bg-white px-3.5 py-2 text-sm font-medium text-neutral-700 shadow-xs transition-colors hover:border-neutral-300 hover:bg-neutral-50 disabled:opacity-50"
          >
            {allFilteredSelected ? "Deseleccionar todo" : "Seleccionar todo"}
          </button>
        </div>

        {/* Con que fecha y de que cuenta. Vale para todo lo que se marque abajo, una vez y no
            documento por documento. La fecha va primero porque es la que casi siempre hay que
            cambiar: se captura el lunes lo que se pago el viernes. */}
        <div className="flex flex-wrap items-center gap-3 rounded-md border border-neutral-200 bg-white px-3 py-2 text-sm">
          <label htmlFor="fechaDePago" className="font-medium text-neutral-700">
            Fecha de pago
          </label>
          <input
            id="fechaDePago"
            type="date"
            value={fechaDePago}
            onChange={(e) => setFechaDePago(e.target.value || todayInputValue())}
            className="rounded-md border border-neutral-200 px-3 py-1.5 text-sm"
          />
          {(cuentas.length > 0 || saldoAFavor > 0) && (
            <>
              <label htmlFor="cuentaDePago" className="font-medium text-neutral-700">
                Pagando con
              </label>
              <select
                id="cuentaDePago"
                ref={selectorDeCuenta}
                value={cuentaId}
                onChange={(e) => {
                  setCuentaId(e.target.value);
                  setFaltaCuenta(false);
                }}
                className={
                  faltaCuenta
                    ? "rounded-md border-2 border-red-400 px-3 py-1.5 text-sm"
                    : "rounded-md border border-neutral-200 px-3 py-1.5 text-sm"
                }
              >
                <option value="">Elige la cuenta...</option>
                {/* El saldo a favor va antes que las cuentas: si hay anticipo sin repartir, es
                    casi siempre con lo que toca pagar, porque ese dinero ya se entrego. */}
                {saldoAFavor > 0 && (
                  <option value={PAGAR_CON_ANTICIPO}>
                    Saldo a favor ({money(saldoAFavor)} disponible)
                  </option>
                )}
                {cuentas.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
                <option value={SIN_CUENTA}>Sin registrar la salida</option>
              </select>
            </>
          )}
          <span className="text-xs text-neutral-500">
            {cuentas.length === 0 && saldoAFavor === 0
              ? "Se registra el pago al proveedor con esa fecha."
              : cuentaId === PAGAR_CON_ANTICIPO
                ? "Se descuenta del anticipo que ya le entregaste. No sale dinero de ninguna cuenta hoy."
                : cuentaId === SIN_CUENTA
                  ? "Se registra el pago al proveedor, pero no de donde salio el dinero."
                  : cuentaId
                    ? "Lo que marques como pagado sale de esa cuenta, con esa fecha."
                    : "Elige de donde sale el dinero antes de marcar algo como pagado."}
          </span>
          {faltaCuenta && (
            <p className="w-full text-xs font-medium text-red-600">
              Falta decir con que cuenta se pago. Si no quieres registrar de donde salio el
              dinero, elige &laquo;Sin registrar la salida&raquo;.
            </p>
          )}
        </div>

        {selected.size > 0 && (
          <div className="flex items-center gap-3 rounded-md bg-neutral-50 px-3 py-2 text-sm">
            <span className="text-neutral-600">{selected.size} documento(s) seleccionado(s)</span>
            <button
              type="button"
              onClick={bulkPay}
              disabled={bulkPending}
              className="rounded-md bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-neutral-800 disabled:opacity-50"
            >
              Pagar todo lo seleccionado
            </button>
            <button
              type="button"
              onClick={bulkUnpay}
              disabled={bulkPending}
              className="rounded-md border border-neutral-200 px-3 py-1.5 text-sm font-medium text-neutral-700 hover:bg-neutral-100 disabled:opacity-50"
            >
              Quitar pago de seleccionados
            </button>
          </div>
        )}

        <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-sm">
          <table className="w-full text-sm">
            <thead className="border-b border-neutral-200 bg-neutral-50 text-left text-neutral-500">
              <tr>
                <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]"></th>
                <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">Factura</th>
                <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">Fecha</th>
                <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em] text-right">Total</th>
                <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em] text-right">Abonado</th>
                <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">Vence</th>
                <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">Fecha de pago</th>
                <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">Cuenta</th>
                <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em] text-center">Pagado</th>
                <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em] text-center">Abonar</th>
              </tr>
            </thead>
            <tbody>
              {filteredRows.length === 0 && (
                <tr>
                  <td colSpan={10} className="px-4 py-6 text-center text-neutral-400">
                    {documentos.length === 0
                      ? "Este proveedor todavia no tiene compras registradas."
                      : "Ningun documento coincide con los filtros."}
                  </td>
                </tr>
              )}
              {filteredRows.map((row) => (
                <FolioPaymentRow
                  key={row.docKey}
                  supplierId={supplier.id}
                  row={row}
                  checked={selected.has(row.docKey)}
                  onToggleChecked={(checked) => toggleRow(row.docKey, checked)}
                  cuentas={cuentas}
                  cuentaId={cuentaId}
                  fechaDePago={fechaDePago}
                  saldoAFavor={saldoAFavor}
                  faltaDecidirCuenta={faltaDecidirCuenta}
                  avisarError={setAviso}
                />
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {orphanedFolioRows.length > 0 && (
        <div className="space-y-3">
          <h2 className="text-lg font-semibold text-neutral-900">⚠️ Pagos sin compra asociada</h2>
          <p className="text-sm text-neutral-500">
            Estos folios tienen un pago registrado, pero la compra correspondiente ya no existe (se
            elimino despues de haberse pagado). Esto desajusta el saldo del proveedor -- quita el
            pago para corregirlo, o vuelve a capturar la compra si el pago si es valido.
          </p>
          <div className="overflow-hidden rounded-lg border border-amber-200 bg-amber-50">
            <table className="w-full text-sm">
              <thead className="bg-amber-100/60 text-left text-amber-800">
                <tr>
                  <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">Folio</th>
                  <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em] text-right">Pagado</th>
                  <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">Fecha de pago</th>
                  <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]"></th>
                </tr>
              </thead>
              <tbody>
                {orphanedFolioRows.map((row) => (
                  <tr key={row.folio} className="border-t border-amber-200">
                    <td className="px-4 py-3 text-amber-900">{row.folioLabel}</td>
                    <td className="px-4 py-3 text-right text-amber-900">{money(row.amount)}</td>
                    <td className="px-4 py-3 text-amber-900">{row.paidDateLabel ?? "-"}</td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        className="text-sm text-red-600 hover:underline"
                        onClick={() => {
                          const formData = new FormData();
                          formData.set("supplierId", supplier.id);
                          formData.set("docs", claveDeFolio(row.folio));
                          startBulkTransition(async () => {
                            const { error } = await resetFolios(formData);
                            if (error) setAviso(error);
                          });
                        }}
                      >
                        Quitar pago
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="space-y-3">
        <div>
          <h2 className="text-lg font-semibold text-neutral-900">Anticipos</h2>
          <p className="text-sm text-neutral-500">
            Dinero que ya le entregaste a {supplier.name} y que todavia no se le asigna a ninguna
            factura. Cuando llegue el folio, lo pagas eligiendo &laquo;Saldo a favor&raquo; arriba.
          </p>
        </div>

        <form
          action={(formData) => {
            formData.set("supplierId", supplier.id);
            startBulkTransition(async () => {
              const { error } = await crearAnticipo(undefined, formData);
              if (error) setAviso(error);
              else router.refresh();
            });
          }}
          className="flex flex-wrap items-end gap-3 rounded-xl border border-neutral-200 bg-white p-4 shadow-sm"
        >
          <div className="space-y-1">
            <label className="block text-xs font-medium text-neutral-500">Cuanto le diste</label>
            <input
              name="amount"
              type="number"
              step="0.01"
              min="0.01"
              required
              placeholder="0.00"
              className="w-32 rounded-md border border-neutral-200 px-3 py-1.5 text-sm"
            />
          </div>
          <div className="space-y-1">
            <label className="block text-xs font-medium text-neutral-500">Cuando</label>
            <input
              name="paidDate"
              type="date"
              required
              defaultValue={hoy}
              className="rounded-md border border-neutral-200 px-3 py-1.5 text-sm"
            />
          </div>
          {cuentas.length > 0 && (
            <div className="space-y-1">
              <label className="block text-xs font-medium text-neutral-500">De que cuenta salio</label>
              <select
                name="accountId"
                defaultValue=""
                className="rounded-md border border-neutral-200 px-3 py-1.5 text-sm"
              >
                <option value="">Sin registrar la salida</option>
                {cuentas.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="min-w-[12rem] flex-1 space-y-1">
            <label className="block text-xs font-medium text-neutral-500">Nota (opcional)</label>
            <input
              name="note"
              type="text"
              placeholder="Ej. deposito para el pedido de navidad"
              className="w-full rounded-md border border-neutral-200 px-3 py-1.5 text-sm"
            />
          </div>
          <button
            type="submit"
            disabled={bulkPending}
            className="rounded-md bg-neutral-900 px-4 py-1.5 text-sm font-medium text-white disabled:opacity-50"
          >
            Registrar anticipo
          </button>
        </form>

        {anticipos.length > 0 && (
          <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-sm">
            <table className="w-full text-sm">
              <thead className="border-b border-neutral-200 bg-neutral-50 text-left text-neutral-500">
                <tr>
                  <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">Fecha</th>
                  <th className="px-4 py-3 text-right text-[11px] font-semibold uppercase tracking-[0.08em]">Monto</th>
                  <th className="px-4 py-3 text-right text-[11px] font-semibold uppercase tracking-[0.08em]">Ya usado</th>
                  <th className="px-4 py-3 text-right text-[11px] font-semibold uppercase tracking-[0.08em]">Disponible</th>
                  <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">Cuenta</th>
                  <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">Nota</th>
                  <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]"></th>
                </tr>
              </thead>
              <tbody>
                {anticipos.map((a) => (
                  <tr key={a.id} className="border-t border-neutral-100 transition-colors hover:bg-neutral-50">
                    <td className="px-4 py-3 text-neutral-500">{a.fechaLabel}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{money(a.monto)}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-neutral-500">
                      {a.aplicado > 0 ? money(a.aplicado) : "-"}
                    </td>
                    <td
                      className={
                        a.disponible > 0
                          ? "px-4 py-3 text-right font-medium tabular-nums text-emerald-700"
                          : "px-4 py-3 text-right tabular-nums text-neutral-300"
                      }
                    >
                      {a.disponible > 0 ? money(a.disponible) : "agotado"}
                    </td>
                    <td className="px-4 py-3 text-neutral-500">{a.cuentaLabel ?? "-"}</td>
                    <td className="px-4 py-3 text-neutral-500">{a.nota ?? "-"}</td>
                    <td className="px-4 py-3 text-right">
                      {/* Solo se puede borrar lo que no se ha repartido. Quitarlo despues
                          dejaria folios cobrados sin con que; el servidor tambien lo impide. */}
                      {a.aplicado === 0 ? (
                        <button
                          type="button"
                          className="text-sm text-red-600 hover:underline"
                          onClick={() => {
                            const formData = new FormData();
                            formData.set("id", a.id);
                            formData.set("supplierId", supplier.id);
                            startBulkTransition(async () => {
                              const { error } = await deleteAdvancePayment(formData);
                              if (error) setAviso(error);
                              else router.refresh();
                            });
                          }}
                        >
                          Eliminar
                        </button>
                      ) : (
                        <span className="text-xs text-neutral-400">ya se uso</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

    </div>
  );
}
