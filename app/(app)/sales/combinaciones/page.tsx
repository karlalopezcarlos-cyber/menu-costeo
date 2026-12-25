import Link from "next/link";

import { requireSucursalContext } from "@/lib/tenant";
import { todayDateInputValue } from "@/lib/date-inputs";
import { formatMoney } from "@/lib/format";
import { computeCombinaciones } from "@/lib/ventas/combinaciones";
import CombinacionesTable from "./CombinacionesTable";

/**
 * Costo por combinacion.
 *
 * El punto de venta manda cada modificador como su propio renglon, con el sabor y el gramaje
 * en el nombre, asi que se puede armar el plato y costearlo: 6 boneless con parmesano cuesta
 * veinte veces lo que con lemon pepper, y hasta ahora no habia donde verlo.
 */
export default async function CombinacionesPage({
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
  const esFecha = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);

  const hoy = todayDateInputValue();
  // Por omision el mes corriente: una combinacion sale pocas veces al dia y con un solo dia la
  // comparacion entre sabores no dice nada.
  const primeroDelMes = `${hoy.slice(0, 7)}-01`;
  const desdeTexto = esFecha(leer("desde")) ? leer("desde") : primeroDelMes;
  const hastaTexto = esFecha(leer("hasta")) ? leer("hasta") : hoy;

  const todas = leer("todas") === "1";

  const desde = new Date(`${desdeTexto}T00:00:00.000Z`);
  const hasta = new Date(`${hastaTexto}T00:00:00.000Z`);

  const datos =
    desde.getTime() > hasta.getTime()
      ? {
          combinaciones: [],
          extras: [],
          costoDeCombinaciones: 0,
          costoDeExtras: 0,
          sinCostear: [] as string[],
        }
      : await computeCombinaciones(
          user.organizationId,
          user.sucursalId,
          desde,
          hasta,
          undefined,
          todas,
        );

  const sinPrecio = datos.combinaciones.filter((c) => c.precio === null).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-neutral-900">
            Costo por combinacion
          </h1>
          <p className="mt-2 max-w-3xl text-sm text-neutral-500">
            Cada sabor con cada presentacion, armado y costeado: la proteina mas la salsa, con
            el gramaje que de verdad lleva.
          </p>
        </div>
        <Link href="/sales" className="shrink-0 text-sm text-neutral-500 hover:underline">
          Volver a Ventas
        </Link>
      </div>

      <form className="flex flex-wrap items-end gap-3 rounded-xl border border-neutral-200 bg-white p-4 shadow-sm">
        <div className="space-y-1">
          <label className="block text-xs font-medium text-neutral-500">Desde</label>
          <input
            type="date"
            name="desde"
            defaultValue={desdeTexto}
            max={hoy}
            className="rounded-md border border-neutral-200 px-3 py-1.5 text-sm"
          />
        </div>
        <div className="space-y-1">
          <label className="block text-xs font-medium text-neutral-500">Hasta</label>
          <input
            type="date"
            name="hasta"
            defaultValue={hastaTexto}
            max={hoy}
            className="rounded-md border border-neutral-200 px-3 py-1.5 text-sm"
          />
        </div>
        <label className="flex items-center gap-2 pb-1.5 text-sm text-neutral-700">
          <input type="checkbox" name="todas" value="1" defaultChecked={todas} className="size-4" />
          Incluir las que no se vendieron
        </label>
        <button
          type="submit"
          className="rounded-md bg-neutral-900 px-4 py-1.5 text-sm font-medium text-white"
        >
          Ver
        </button>
        <div className="ml-auto text-right">
          <div className="text-xs text-neutral-500">Costo de combinaciones en el periodo</div>
          <div className="text-xl font-semibold tabular-nums text-neutral-900">
            {formatMoney(datos.costoDeCombinaciones, 2)}
          </div>
          {datos.costoDeExtras > 0 && (
            <div className="text-xs text-neutral-400">
              mas {formatMoney(datos.costoDeExtras, 2)} de aderezos y extras
            </div>
          )}
        </div>
      </form>

      {sinPrecio > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <b>Falta el precio de los platos</b> y por eso la utilidad sale en blanco en{" "}
          {sinPrecio} {sinPrecio === 1 ? "combinacion" : "combinaciones"}. El punto de venta
          reporta estas piezas en $0 porque salen dentro de una promocion.
          <br />
          No hay que capturar un precio por sabor: el precio va en las recetas de{" "}
          <b>piezas</b> &mdash;&laquo;8 ALITAS&raquo;, &laquo;12 BONELESS&raquo;&mdash; porque el
          cliente paga el plato y escoge la salsa. Son unas cuantas, y en cuanto les pongas
          &laquo;Precio de venta&raquo; en{" "}
          <Link href="/recipes" className="font-medium underline underline-offset-2">
            Recetas
          </Link>
          , la utilidad aparece sola en todos los sabores de esa presentacion.
        </div>
      )}

      {datos.sinCostear.length > 0 && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
          <b>No se pudo costear la proteina</b> de {datos.sinCostear.length} combinacion(es):{" "}
          {datos.sinCostear.slice(0, 5).join(", ")}
          {datos.sinCostear.length > 5 ? "..." : ""}. Falta una receta de piezas (por ejemplo
          &laquo;8 BONELESS&raquo;) con sus ingredientes.
        </div>
      )}

      {datos.combinaciones.length === 0 && datos.extras.length === 0 ? (
        <div className="rounded-xl border border-neutral-200 bg-white px-4 py-10 text-center text-sm text-neutral-500 shadow-sm">
          No hay modificadores en ese periodo. Esta pantalla lee los renglones que el punto de
          venta manda como &laquo;R. ...&raquo;.
        </div>
      ) : (
        <CombinacionesTable combinaciones={datos.combinaciones} extras={datos.extras} />
      )}
    </div>
  );
}
