import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { todayDateInputValue } from "@/lib/date-inputs";
import { formatDateTime, formatMoney } from "@/lib/format";
import { loadSalesIvaRate } from "@/lib/menu-engineering";
import { computeQueSeVendio } from "@/lib/ventas/que-se-vendio";
import QueSeVendioTable from "../QueSeVendioTable";
import VentasDeHoy from "../../_components/VentasDeHoy";

/**
 * Que se vendio hoy.
 *
 * La pregunta de la noche: llevas aqui todo el dia y quieres ver que salio. Por eso el dia de
 * hoy viene puesto y por eso cuenta lo que va del dia aunque todavia no sea venta cargada.
 */
export default async function QueSeVendioPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireSucursalContext();
  const raw = await searchParams;
  const leer = (key: string) => {
    const value = raw[key];
    return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
  };

  const hoy = todayDateInputValue();
  const dia = /^\d{4}-\d{2}-\d{2}$/.test(leer("dia")) ? leer("dia") : hoy;
  const esHoy = dia === hoy;
  const ivaMode = leer("iva") === "sin" ? "sin" : "con";
  const fecha = new Date(`${dia}T00:00:00.000Z`);

  const ivaRate = await loadSalesIvaRate(user.sucursalId);
  const datos = await computeQueSeVendio(
    user.organizationId,
    user.sucursalId,
    fecha,
    fecha,
    ivaMode,
    ivaRate,
  );

  const hayAnalytics =
    (await prisma.analyticsEmpresa.count({
      where: { sucursalId: user.sucursalId, conexion: { activa: true } },
    })) > 0;

  const otroDia = (d: string) => `/sales/que-se-vendio?dia=${d}&iva=${ivaMode}`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-neutral-900">
            ¿Que se ha vendido?
          </h1>
          <p className="mt-2 max-w-3xl text-sm text-neutral-500">
            Lo que salio{" "}
            {esHoy ? (
              <b>hoy</b>
            ) : (
              <>
                el <b>{dia}</b>
              </>
            )}
            , de lo que mas vendio para abajo, y en que se fue cada platillo.
          </p>
          {esHoy && hayAnalytics && (
            <div className="mt-2">
              <VentasDeHoy
                bajadoEn={datos.bajadoEn ? formatDateTime(datos.bajadoEn) : null}
                platillos={datos.platillos.length}
              />
            </div>
          )}
        </div>
        <Link href="/sales" className="shrink-0 text-sm text-neutral-500 hover:underline">
          Volver a Ventas
        </Link>
      </div>

      <form className="flex flex-wrap items-end gap-3 rounded-xl border border-neutral-200 bg-white p-4 shadow-sm">
        <label className="flex flex-col gap-1 text-xs font-medium uppercase tracking-wide text-neutral-500">
          Dia
          <input
            type="date"
            name="dia"
            defaultValue={dia}
            max={hoy}
            className="rounded-md border border-neutral-200 px-3 py-2 text-sm font-normal normal-case tracking-normal text-neutral-900"
          />
        </label>
        <input type="hidden" name="iva" value={ivaMode} />
        <button
          type="submit"
          className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-neutral-800"
        >
          Ver
        </button>
        {!esHoy && (
          <Link
            href={otroDia(hoy)}
            className="rounded-md border border-neutral-200 px-4 py-2 text-sm font-medium text-neutral-700 transition-colors hover:bg-neutral-50"
          >
            Volver a hoy
          </Link>
        )}
        <div className="ml-auto flex overflow-hidden rounded-md border border-neutral-200">
          {(["con", "sin"] as const).map((m) => (
            <Link
              key={m}
              href={`/sales/que-se-vendio?dia=${dia}&iva=${m}`}
              className={`px-3 py-2 text-sm font-medium transition-colors ${
                ivaMode === m ? "bg-neutral-900 text-white" : "bg-white text-neutral-600 hover:bg-neutral-50"
              }`}
            >
              {m === "con" ? "Con IVA" : "Sin IVA"}
            </Link>
          ))}
        </div>
      </form>

      {datos.provisional && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <b>El dia va corriendo.</b> Estos numeros son los del punto de venta hasta la hora de
          arriba y todavia se mueven. No son una venta cargada: no entran al estado de resultados
          ni descuentan inventario hasta que el dia cierre.
        </p>
      )}

      {datos.sinEquivalencia.length > 0 && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
          <b>
            {datos.sinEquivalencia.length}{" "}
            {datos.sinEquivalencia.length === 1 ? "platillo" : "platillos"} que no estan en estos
            numeros
          </b>
          , porque Fondo no sabe que receta son
          {datos.sinEquivalencia.some((s) => s.dinero > 0) && (
            <>
              {" "}
              ({formatMoney(datos.sinEquivalencia.reduce((s, x) => s + x.dinero, 0))} de venta sin
              contar)
            </>
          )}
          :{" "}
          {datos.sinEquivalencia
            .slice(0, 8)
            .map((s) => s.nombre)
            .join(", ")}
          {datos.sinEquivalencia.length > 8 && "..."}.{" "}
          <Link href="/sales/aliases" className="font-medium underline">
            Amarralos aqui
          </Link>
          .
        </div>
      )}

      {datos.platillos.length === 0 ? (
        <p className="rounded-xl border border-neutral-200 bg-white px-4 py-8 text-center text-sm text-neutral-500">
          {esHoy
            ? "Todavia no hay nada vendido hoy, o las ventas de hoy no se han traido."
            : "Ese dia no tiene ventas."}
        </p>
      ) : (
        <QueSeVendioTable platillos={datos.platillos} categorias={datos.categorias} />
      )}
    </div>
  );
}
