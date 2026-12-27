import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { todayDateInputValue } from "@/lib/date-inputs";
import { computeInventarioAlCorte } from "@/lib/kardex";
import { claveDeArticulo, consumoDeHoy, sinConsumo } from "@/lib/analytics/vendido-hoy";
import { formatDateTime } from "@/lib/format";
import VentasDeHoy from "../_components/VentasDeHoy";
import ExistenciasTable, { type FilaDeExistencia } from "./ExistenciasTable";
import FiltroDeAlmacen from "../_components/FiltroDeAlmacen";
import { almacenesAlCapturar } from "@/lib/almacenes/captura";
import { recetasDelAlmacen, resolverAlmacenDeLectura } from "@/lib/almacenes/lectura";
import { almacenesVisibles } from "@/lib/almacenes/permiso";

/**
 * Existencias: cuanto hay de cada cosa, hoy o a una fecha de corte.
 *
 * No hay motor nuevo. Es el mismo `computeInventarioAlCorte` que usan Kardex y Rotacion, en
 * modo catalogo completo para que un articulo en cero tambien salga: la pregunta de esta
 * pantalla es "cuanto tengo de X", y "no aparece en la lista" no contesta eso.
 *
 * La existencia es TEORICA: es lo que el sistema cree que hay, no lo que hay. Comparada contra
 * un conteo real, la diferencia es la merma que nadie registro, y eso se mide en Auditoria.
 */
export default async function ExistenciasPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireSucursalContext();
  const visibles = almacenesVisibles(user);
  const raw = await searchParams;
  const leer = (key: string) => {
    const value = raw[key];
    return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
  };

  const hoy = todayDateInputValue();
  const corte = leer("corte") || hoy;
  const esHoy = corte === hoy;
  // Vacio = todos los almacenes, que es la suma y es el inventario de la sucursal. Un id que no
  // sea de esta sucursal lo descarta el motor y tambien cae en todos (ver
  // resolverAlmacenDeLectura): nunca muestra el inventario de otro lado.
  const almacenPedido = leer("almacen");

  const [inventario, productos, recorte] = await Promise.all([
    computeInventarioAlCorte(user.organizationId, user.sucursalId, corte, {
      catalogoCompleto: true,
      warehouseId: almacenPedido || null,
      visibles,
    }),
    prisma.product.findMany({
      where: { organizationId: user.organizationId, archivedAt: null },
      select: { id: true, category: { select: { id: true, name: true } } },
    }),
    almacenesAlCapturar(user.organizationId, user.sucursalId, undefined, visibles),
  ]);

  // Ver FiltroDeAlmacen: con un solo almacen el filtro no se pinta, y si ese uno es porque
  // asi se lo marcaron, hay que decirle de que almacen son los numeros que esta viendo.
  const { almacenes, recortada } = recorte;

  // Lo que lleva vendido el punto de venta hoy y todavia no es venta cargada. Solo aplica
  // mirando hoy: a una fecha pasada el dia ya cerro y su consumo esta en el motor de siempre.
  //
  // Mirando UN almacen solo cuenta lo que se descuenta de ahi: restarle a la panaderia el
  // consumo del dia de toda la sucursal mostraria un faltante inventado.
  const almacenDeLectura = almacenPedido
    ? await resolverAlmacenDeLectura(
        user.organizationId,
        user.sucursalId,
        almacenPedido,
        undefined,
        visibles,
      )
    : null;
  const vendidoHoy = esHoy
    ? await consumoDeHoy(
        user.organizationId,
        user.sucursalId,
        hoy,
        (await recetasDelAlmacen(user.organizationId, almacenDeLectura)) ?? undefined,
      )
    : sinConsumo();

  // El sello se ensenia donde hay de donde traer, aunque hoy todavia no haya nada bajado: que
  // diga "todavia no se han traido" es informacion, y un hueco en blanco no.
  const hayAnalytics =
    (await prisma.analyticsEmpresa.count({
      where: { sucursalId: user.sucursalId, conexion: { activa: true } },
    })) > 0;

  const categoriaDe = new Map(productos.map((p) => [p.id, p.category]));

  const filas: FilaDeExistencia[] = inventario.rows.map((row) => {
    const categoria = row.articuloTipo === "producto" ? (categoriaDe.get(row.articuloId) ?? null) : null;
    const salioHoy = vendidoHoy.porArticulo.get(claveDeArticulo(row.articuloTipo, row.articuloId)) ?? 0;
    return {
      ...row,
      categoryId: categoria?.id ?? null,
      categoryName: categoria?.name ?? null,
      salioHoy,
      quedaAhorita: row.saldo - salioHoy,
    };
  });

  // Solo las categorias que de verdad tienen algo en la tabla: ofrecer un filtro que la deja
  // vacia es ofrecer un callejon.
  const presentes = new Map<string, string>();
  for (const f of filas) if (f.categoryId && f.categoryName) presentes.set(f.categoryId, f.categoryName);
  const categorias = [...presentes.entries()]
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name, "es"));

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-neutral-900">Existencias</h1>
          <p className="mt-2 max-w-3xl text-sm text-neutral-500">
            Cuanto hay de cada producto y subreceta. Es la existencia <b>teorica</b>: el ultimo
            conteo fisico mas todo lo que entro y salio despues —compras, ventas, produccion,
            transformaciones, mermas y traspasos—. Es lo que el sistema cree que hay; la
            diferencia contra un conteo real se mide en Auditoria.
          </p>
          {esHoy && hayAnalytics && (
            <div className="mt-2">
              <VentasDeHoy
                bajadoEn={vendidoHoy.bajadoEn ? formatDateTime(vendidoHoy.bajadoEn) : null}
                platillos={vendidoHoy.platillos}
              />
            </div>
          )}
        </div>
        <Link href="/inventory" className="shrink-0 text-sm text-neutral-500 hover:underline">
          Ir a conteos
        </Link>
      </div>

      <form className="flex flex-wrap items-end gap-3 rounded-xl border border-neutral-200 bg-white p-4 shadow-sm">
        <label className="flex flex-col gap-1 text-xs font-medium uppercase tracking-wide text-neutral-500">
          Existencia al dia
          <input
            type="date"
            name="corte"
            defaultValue={corte}
            max={hoy}
            className="rounded-md border border-neutral-200 px-3 py-2 text-sm font-normal normal-case tracking-normal text-neutral-900"
          />
        </label>
        <FiltroDeAlmacen almacenes={almacenes} valor={almacenPedido} recortada={recortada} />
        <button
          type="submit"
          className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-neutral-800"
        >
          Ver
        </button>
        {!esHoy && (
          <Link
            href={almacenPedido ? `/existencias?almacen=${almacenPedido}` : "/existencias"}
            className="rounded-md border border-neutral-200 px-4 py-2 text-sm font-medium text-neutral-700 transition-colors hover:bg-neutral-50"
          >
            Volver a hoy
          </Link>
        )}
        <p className="text-xs text-neutral-400">
          {esHoy ? "Existencia de ahora mismo." : `A esa fecha; se ignora todo lo posterior.`} Sobre
          el {inventario.basisLabel.toLowerCase()}.
        </p>
      </form>

      {inventario.sinConteo && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <b>Sin conteo base: existencia no confiable.</b> No hay ningun conteo fisico{" "}
          {almacenDeLectura ? `en ${almacenDeLectura.nombre}` : "en esta sucursal"}, asi que el
          saldo se arrastro desde el primer movimiento registrado. Levanta un conteo y a partir de
          ahi estos numeros valen.
        </p>
      )}

      {vendidoHoy.bajadoEn && (
        <p className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-900">
          <b>Descontando lo que va del dia.</b> Ese consumo todavia no es una venta cargada: se
          resta aqui para que veas con que te quedas ahorita, y no toca el costo ni la auditoria.
          {vendidoHoy.sinReceta.length > 0 && (
            <>
              {" "}
              <b>
                {vendidoHoy.sinReceta.length}{" "}
                {vendidoHoy.sinReceta.length === 1 ? "platillo vendido" : "platillos vendidos"} sin
                receta
              </b>{" "}
              no se esta descontando: {vendidoHoy.sinReceta.slice(0, 6).join(", ")}
              {vendidoHoy.sinReceta.length > 6 ? "..." : ""}.
            </>
          )}
        </p>
      )}

      <ExistenciasTable filas={filas} categorias={categorias} hayVentaDeHoy={!!vendidoHoy.bajadoEn} />
    </div>
  );
}
