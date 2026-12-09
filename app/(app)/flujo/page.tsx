import Link from "next/link";
import { requirePanelContext } from "@/lib/tenant";
import { puedeVerCuentas } from "@/lib/cuentas/acceso";
import { formatMoney } from "@/lib/format";
import {
  computeFlujoDeEfectivo,
  cuentasParaElFlujo,
  hoyEnClave,
  primeroDelMes,
  type RenglonDeFlujo,
} from "@/lib/flujo-de-efectivo";
import Seccion, { Montos } from "./Seccion";
import Arqueo, { Diferencia } from "./Arqueo";

export const metadata = { title: "Flujo de efectivo" };

function esClave(valor: string | undefined): valor is string {
  return typeof valor === "string" && /^\d{4}-\d{2}-\d{2}$/.test(valor);
}

function comoLista(valor: string | string[] | undefined): string[] {
  if (!valor) return [];
  return Array.isArray(valor) ? valor : [valor];
}

function formatoLargo(clave: string): string {
  return new Date(`${clave}T00:00:00.000Z`).toLocaleDateString("es-MX", {
    timeZone: "UTC",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

/** Renglon normal de la tabla: una etiqueta y sus montos. */
function Fila({
  renglon,
  cuentas,
  conTotal,
  tono = "normal",
  titulo,
}: {
  renglon: RenglonDeFlujo;
  cuentas: { id: string }[];
  conTotal: boolean;
  tono?: "normal" | "fuerte" | "destacado";
  titulo?: string;
}) {
  const clases =
    tono === "destacado"
      ? "border-t border-neutral-200 bg-amber-50 font-semibold"
      : tono === "fuerte"
        ? "border-t border-neutral-200 font-semibold"
        : "border-t border-neutral-100";
  return (
    <tr className={clases}>
      <td className="px-2 py-2" title={titulo}>
        {renglon.label}
      </td>
      <Montos renglon={renglon} cuentas={cuentas} conTotal={conTotal} negrita={tono !== "normal"} />
    </tr>
  );
}

/** Separador con titulo: INGRESOS, EGRESOS. */
function Banda({ texto, columnas }: { texto: string; columnas: number }) {
  return (
    <tr className="border-t border-neutral-200 bg-neutral-50">
      <td
        colSpan={columnas}
        className="px-2 py-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-neutral-500"
      >
        {texto}
      </td>
    </tr>
  );
}

export default async function FlujoPage({
  searchParams,
}: {
  searchParams: Promise<{ desde?: string; hasta?: string; cuenta?: string | string[] }>;
}) {
  const params = await searchParams;
  // El middleware lee la cookie sin releer la base: en el primer request despues de quitarle el
  // panel a alguien todavia lo dejaria pasar. Aqui esta el dinero, asi que se revisa de nuevo.
  const user = await requirePanelContext("CASH_FLOW");

  const hoy = hoyEnClave();
  const hasta = esClave(params.hasta) ? params.hasta : hoy;
  // Del primero del mes a hoy: es el periodo que se consulta casi siempre, y asi la pantalla
  // dice algo util desde el primer segundo sin que nadie toque un filtro.
  const desdeCrudo = esClave(params.desde) ? params.desde : primeroDelMes(hasta);
  // Al reves se enderezan solas en vez de devolver un reporte vacio que parece una falla.
  const [desde, hastaOrdenado] = desdeCrudo > hasta ? [hasta, desdeCrudo] : [desdeCrudo, hasta];

  const disponibles = await cuentasParaElFlujo(user.organizationId, user.sucursalId);
  const pedidas = comoLista(params.cuenta);
  const validas = new Set(disponibles.map((c) => c.id));
  // Sin eleccion, las cuentas vivas. Las archivadas se pueden pedir a mano, para poder leer un
  // periodo viejo en el que todavia tenian dinero.
  const elegidas = pedidas.filter((id) => validas.has(id));
  const accountIds = elegidas.length > 0 ? elegidas : disponibles.filter((c) => c.activa).map((c) => c.id);

  const flujo = await computeFlujoDeEfectivo(
    user.organizationId,
    user.sucursalId,
    desde,
    hastaOrdenado,
    accountIds,
  );

  const cuentas = flujo.cuentas;
  // Con una sola cuenta, la columna de total repetiria la de al lado.
  const conTotal = cuentas.length > 1;
  const columnas = 1 + cuentas.length + (conTotal ? 1 : 0);
  const puedeCapturarArqueo = puedeVerCuentas(user);

  const query = new URLSearchParams({ desde, hasta: hastaOrdenado });
  for (const id of accountIds) query.append("cuenta", id);
  const volverA = `/flujo?${query.toString()}`;

  if (disponibles.length === 0) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-semibold tracking-tight text-neutral-900">Flujo de efectivo</h1>
        <p className="rounded-xl border border-neutral-200 bg-white p-5 text-sm text-neutral-500">
          Esta sucursal todavia no tiene cuentas, y el flujo de efectivo se arma con lo que entra
          y sale de ellas. Dalas de alta en{" "}
          <Link href="/accounts" className="text-brand-600 hover:underline">
            Cuentas
          </Link>{" "}
          y este reporte se llena solo.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-neutral-900">Flujo de efectivo</h1>
        <p className="mt-2 max-w-3xl text-sm text-neutral-500">
          De donde salio y a donde se fue el dinero, cuenta por cuenta. No es el Estado de
          Resultados: aquel mide si el negocio <span className="font-medium text-neutral-700">gana</span>,
          este mide si <span className="font-medium text-neutral-700">tiene</span>. Una compra a
          credito pesa en aquel el dia que llega y en este el dia que se paga.
        </p>
      </div>

      {/* Formulario GET: los filtros viajan en la URL, asi que el periodo que estas viendo se
          puede guardar en favoritos y mandar por WhatsApp tal cual. */}
      <form method="get" className="rounded-xl border border-neutral-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-end gap-4">
          <label className="text-sm">
            <span className="block text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-500">
              Del
            </span>
            <input
              type="date"
              name="desde"
              defaultValue={desde}
              className="mt-1 rounded-md border border-neutral-200 px-2 py-1.5 text-sm shadow-xs"
            />
          </label>
          <label className="text-sm">
            <span className="block text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-500">
              Al
            </span>
            <input
              type="date"
              name="hasta"
              defaultValue={hastaOrdenado}
              className="mt-1 rounded-md border border-neutral-200 px-2 py-1.5 text-sm shadow-xs"
            />
          </label>
          <div className="min-w-0 flex-1">
            <span className="block text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-500">
              Cuentas
            </span>
            <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
              {disponibles.map((c) => (
                <label key={c.id} className="inline-flex items-center gap-1.5 text-sm text-neutral-700">
                  <input
                    type="checkbox"
                    name="cuenta"
                    value={c.id}
                    defaultChecked={accountIds.includes(c.id)}
                    className="rounded border-neutral-300"
                  />
                  {c.etiqueta}
                  {!c.activa && <span className="text-xs text-neutral-400">(archivada)</span>}
                </label>
              ))}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="submit"
              className="rounded-md bg-neutral-900 px-4 py-1.5 text-sm font-medium text-white transition-colors hover:bg-neutral-700"
            >
              Ver
            </button>
            <a
              href={`/api/export/flujo?${query.toString()}`}
              className="rounded-md border border-neutral-200 px-3 py-1.5 text-sm font-medium text-neutral-700 transition-colors hover:border-neutral-300"
            >
              Exportar a Excel
            </a>
          </div>
        </div>
      </form>

      {cuentas.length === 0 ? (
        <p className="rounded-xl border border-neutral-200 bg-white p-5 text-sm text-neutral-500">
          No elegiste ninguna cuenta. Marca al menos una arriba.
        </p>
      ) : (
        <>
          <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white shadow-sm">
            <table className="w-full min-w-[640px] text-sm">
              <caption className="caption-top px-3 pt-3 text-left text-xs text-neutral-500">
                {flujo.organizationName} · {flujo.sucursalName} · del {formatoLargo(desde)} al{" "}
                {formatoLargo(hastaOrdenado)}
              </caption>
              <thead>
                <tr className="bg-neutral-900 text-left text-white">
                  <th className="px-2 py-2 text-[11px] font-semibold uppercase tracking-[0.08em]">
                    Concepto
                  </th>
                  {cuentas.map((c) => (
                    <th
                      key={c.id}
                      className="px-3 py-2 text-right text-[11px] font-semibold uppercase tracking-[0.08em]"
                    >
                      {c.etiqueta}
                    </th>
                  ))}
                  {conTotal && (
                    <th className="border-l border-neutral-700 px-3 py-2 text-right text-[11px] font-semibold uppercase tracking-[0.08em]">
                      Consolidado
                    </th>
                  )}
                </tr>
              </thead>

              <tbody>
                <Fila
                  renglon={flujo.saldoInicial}
                  cuentas={cuentas}
                  conTotal={conTotal}
                  tono="fuerte"
                  titulo="El saldo de apertura de la cuenta mas todo lo que se movio antes del periodo. No se captura: se arrastra solo."
                />
                <Banda texto="Ingresos" columnas={columnas} />
                <Fila
                  renglon={flujo.ventas}
                  cuentas={cuentas}
                  conTotal={conTotal}
                  titulo="Lo que se mando a cada cuenta al depositar la venta de cada dia, ya neto de la comision de la terminal."
                />
                <Fila renglon={flujo.otrosIngresos} cuentas={cuentas} conTotal={conTotal} />
              </tbody>

              <Seccion seccion={flujo.traspasosRecibidos} cuentas={cuentas} conTotal={conTotal} />

              <tbody>
                {flujo.ajustesDeEntrada && (
                  <Fila renglon={flujo.ajustesDeEntrada} cuentas={cuentas} conTotal={conTotal} />
                )}
                <Fila
                  renglon={flujo.totalIngresos}
                  cuentas={cuentas}
                  conTotal={conTotal}
                  tono="fuerte"
                />
                <Banda texto="Egresos" columnas={columnas} />
              </tbody>

              <Seccion seccion={flujo.proveedores} cuentas={cuentas} conTotal={conTotal} />
              <Seccion seccion={flujo.gastos} cuentas={cuentas} conTotal={conTotal} />
              <Seccion seccion={flujo.traspasosEnviados} cuentas={cuentas} conTotal={conTotal} />

              <tbody>
                {flujo.ajustesDeSalida && (
                  <Fila renglon={flujo.ajustesDeSalida} cuentas={cuentas} conTotal={conTotal} />
                )}
                <Fila
                  renglon={flujo.totalEgresos}
                  cuentas={cuentas}
                  conTotal={conTotal}
                  tono="fuerte"
                />
                <Fila
                  renglon={flujo.saldoFinal}
                  cuentas={cuentas}
                  conTotal={conTotal}
                  tono="destacado"
                  titulo="Saldo inicial mas ingresos menos egresos. Es el mismo numero que muestra la pantalla de Cuentas."
                />
              </tbody>
            </table>
          </div>

          <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white shadow-sm">
            <table className="w-full min-w-[640px] text-sm">
              <caption className="caption-top px-3 pt-3 text-left text-[11px] font-semibold uppercase tracking-[0.12em] text-neutral-500">
                Analisis y conciliacion
              </caption>
              <tbody>
                <Fila
                  renglon={flujo.flujoNeto}
                  cuentas={cuentas}
                  conTotal={conTotal}
                  titulo="Lo que el negocio genero o quemo de verdad. Sin traspasos: mover dinero de la caja al banco no es ingreso ni egreso, es el mismo dinero cambiando de bolsillo."
                />
                <tr className="border-t border-neutral-100">
                  <td className="px-2 py-2" title="Lo que de verdad habia: los billetes contados, o el saldo que dice el banco. Fondo no lo puede saber.">
                    Arqueo de caja / saldo en banco
                    <span className="ml-1 text-xs text-neutral-400">(a mano)</span>
                  </td>
                  {cuentas.map((c) => (
                    <td key={c.id} className="px-3 py-2 text-right">
                      {puedeCapturarArqueo ? (
                        <Arqueo
                          key={`${c.id}:${hastaOrdenado}`}
                          accountId={c.id}
                          fecha={hastaOrdenado}
                          inicial={flujo.arqueo[c.id]}
                          volverA={volverA}
                        />
                      ) : (
                        <span className="tabular-nums text-neutral-500">
                          {flujo.arqueo[c.id] === null ? "—" : formatMoney(flujo.arqueo[c.id]!)}
                        </span>
                      )}
                    </td>
                  ))}
                  {conTotal && (
                    <td className="border-l border-neutral-200 px-3 py-2 text-right tabular-nums">
                      {flujo.arqueoTotal === null ? (
                        <span className="text-xs text-neutral-400">Falta capturar</span>
                      ) : (
                        formatMoney(flujo.arqueoTotal)
                      )}
                    </td>
                  )}
                </tr>
                <tr className="border-t border-neutral-100">
                  <td
                    className="px-2 py-2 font-medium"
                    title="Lo que capturaste menos el saldo final calculado. Negativo = falta dinero; positivo = sobra."
                  >
                    Diferencia por conciliar
                  </td>
                  {cuentas.map((c) => (
                    <td key={c.id} className="px-3 py-2 text-right tabular-nums">
                      <Diferencia valor={flujo.diferencia[c.id]} />
                    </td>
                  ))}
                  {conTotal && (
                    <td className="border-l border-neutral-200 px-3 py-2 text-right tabular-nums">
                      <Diferencia valor={flujo.diferenciaTotal} />
                    </td>
                  )}
                </tr>
              </tbody>
            </table>
            <p className="border-t border-neutral-100 px-3 py-2 text-xs text-neutral-500">
              El arqueo se guarda por cuenta y por dia de corte: el que captures aqui es el del{" "}
              {formatoLargo(hastaOrdenado)}. Dejalo vacio para quitarlo.
            </p>
          </div>

          <p className="max-w-3xl text-xs text-neutral-500">
            La comision de la terminal no aparece como salida: el banco nunca la deposito, asi que
            lo que entra a la cuenta ya viene neto. En el Estado de Resultados si es un gasto,
            porque ahi se mide cuanto costo cobrar con tarjeta.
          </p>
        </>
      )}
    </div>
  );
}
