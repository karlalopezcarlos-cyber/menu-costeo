import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { formatSaleFolio } from "@/lib/sales/folio";
import { formatDateTime, formatMoney } from "@/lib/format";
import { todayDateInputValue } from "@/lib/date-inputs";
import SalesManager from "./SalesManager";
import type { SaleRow } from "./SalesTable";
import DailySalesTable, { type DailySalesInput } from "./DailySalesTable";
import SalesLogTable, { type SaleLogRow } from "./SalesLogTable";
import DeletedDaysPanel, { type DeletedDay } from "./DeletedDaysPanel";
import PeriodFilter from "./PeriodFilter";
import VentasDeHoy from "../_components/VentasDeHoy";
import { loadSalesIvaRate, type IvaMode } from "@/lib/menu-engineering";
import { puedeVerCuentas } from "@/lib/cuentas/acceso";
import { cargarCuentasConSaldo } from "@/lib/cuentas/cuentas";
import { cargarDepositos } from "@/lib/cuentas/deposito";
import { contarNombresPendientes } from "@/lib/ventas/pendientes";
import { diasQueNoSeBajaron } from "@/lib/analytics/bloqueados";
import type { CuentaParaDeposito, DepositoDelDia, TipoDeGasto } from "./DepositoDeDia";

function toDateInputValue(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export default async function SalesPage({
  searchParams,
}: {
  searchParams: Promise<{
    from?: string;
    to?: string;
    vista?: string;
    iva?: string;
    cargado?: string;
  }>;
}) {
  const params = await searchParams;
  const user = await requireSucursalContext();
  const salesIvaRate = await loadSalesIvaRate(user.sucursalId);

  const vistaDiaria = params.vista === "dia";
  // Llega con ?cargado=<lote> justo despues de terminar una importacion: ahi se dice que entro.
  const loteCargado = params.cargado ?? null;
  const vistaBitacora = params.vista === "bitacora";
  const ivaMode: IvaMode = params.iva === "sin" ? "sin" : "con";

  const now = new Date();
  const defaultFrom = new Date(Date.UTC(now.getFullYear(), now.getMonth(), 1));
  const defaultTo = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));

  const from = params.from ? new Date(`${params.from}T00:00:00Z`) : defaultFrom;
  const to = params.to ? new Date(`${params.to}T00:00:00Z`) : defaultTo;

  const [recipes, sales, tickets, ediciones] = await Promise.all([
    prisma.recipe.findMany({
      where: { organizationId: user.organizationId, isMenuItem: true, archivedAt: null },
      orderBy: { name: "asc" },
      select: { id: true, name: true, sellingPrice: true },
    }),
    prisma.dailySale.findMany({
      where: { sucursalId: user.sucursalId, date: { gte: from, lte: to } },
      include: { recipe: true, createdBy: { select: { name: true, email: true } } },
      orderBy: { date: "desc" },
    }),
    prisma.saleTicket.findMany({
      where: { sucursalId: user.sucursalId, date: { gte: from, lte: to } },
      include: { items: true },
    }),
    // Correcciones hechas a mano sobre las ventas del periodo: cuantas y cuando fue la ultima.
    prisma.dailySaleChange.groupBy({
      by: ["dailySaleId"],
      where: {
        sucursalId: user.sucursalId,
        action: "update",
        date: { gte: from, lte: to },
        dailySaleId: { not: null },
      },
      _count: { _all: true },
      _max: { createdAt: true },
    }),
  ]);

  // Cada renglon de ticket tambien incrementa el DailySale del mismo (recipe, fecha); aqui
  // reconstruimos esa relacion en sentido inverso para poder mostrar en Ventas de que ticket(s)
  // viene cada fila agregada (una fila puede juntar mas de un ticket del mismo dia).
  const ticketsByRecipeDate = new Map<string, { id: string; folioLabel: string }[]>();
  for (const ticket of tickets) {
    const dateKey = ticket.date.toISOString().slice(0, 10);
    for (const item of ticket.items) {
      const key = `${item.recipeId}|${dateKey}`;
      const list = ticketsByRecipeDate.get(key) ?? [];
      list.push({ id: ticket.id, folioLabel: formatSaleFolio(ticket.folio) });
      ticketsByRecipeDate.set(key, list);
    }
  }

  const bitacora = vistaBitacora
    ? await prisma.dailySaleChange.findMany({
        where: { sucursalId: user.sucursalId, date: { gte: from, lte: to } },
        orderBy: { createdAt: "desc" },
        take: 300,
        include: {
          recipe: { select: { name: true } },
          changedBy: { select: { name: true, email: true } },
        },
      })
    : [];

  // Dias que se borraron completos y todavia se pueden devolver: un dia cuenta como borrado
  // cuando ya no le queda ninguna venta viva.
  const diasConVenta = new Set(sales.map((sale) => sale.date.toISOString().slice(0, 10)));
  const borradosPorDia = new Map<string, DeletedDay>();
  for (const cambio of bitacora) {
    if (cambio.action !== "delete" || cambio.previousQuantity === null) continue;
    const dateKey = cambio.date.toISOString().slice(0, 10);
    if (diasConVenta.has(dateKey)) continue;

    const importe =
      Number(cambio.previousQuantity) * Number(cambio.previousPrice ?? 0);
    const actual = borradosPorDia.get(dateKey);
    if (actual) {
      actual.ventas += 1;
      actual.importe += importe;
    } else {
      borradosPorDia.set(dateKey, {
        dateKey,
        dateLabel: cambio.date.toLocaleDateString("es-MX", {
          timeZone: "UTC",
          weekday: "long",
          day: "numeric",
          month: "long",
        }),
        ventas: 1,
        importe,
        cuandoLabel: formatDateTime(cambio.createdAt),
        quien: cambio.changedBy?.name ?? cambio.changedBy?.email ?? null,
      });
    }
  }
  const diasBorrados = [...borradosPorDia.values()].sort((a, b) =>
    b.dateKey.localeCompare(a.dateKey),
  );

  const bitacoraRows: SaleLogRow[] = bitacora.map((cambio) => ({
    id: cambio.id,
    whenLabel: formatDateTime(cambio.createdAt),
    saleDateLabel: cambio.date.toLocaleDateString("es-MX", { timeZone: "UTC" }),
    recipeName: cambio.recipe.name,
    action: cambio.action,
    previousQuantity: cambio.previousQuantity ? Number(cambio.previousQuantity) : null,
    newQuantity: cambio.newQuantity ? Number(cambio.newQuantity) : null,
    previousPrice: cambio.previousPrice ? Number(cambio.previousPrice) : null,
    newPrice: cambio.newPrice ? Number(cambio.newPrice) : null,
    source: cambio.source,
    userName: cambio.changedBy?.name ?? cambio.changedBy?.email ?? null,
  }));

  // Un platillo vendido sin ingredientes cuesta cero: se ve rentable al 100%, no descuenta
  // inventario y arrastra el costo teorico de todo el periodo. Pasa solito cuando una venta
  // importada crea el platillo al vuelo y nadie regresa a recetarlo.
  const recetasVendidas = [...new Set(sales.map((sale) => sale.recipeId))];
  const conIngredientes = recetasVendidas.length
    ? await prisma.recipeItem.groupBy({
        by: ["recipeId"],
        where: { recipeId: { in: recetasVendidas } },
        _count: { _all: true },
      })
    : [];
  const recetasConIngredientes = new Set(conIngredientes.map((r) => r.recipeId));

  const sinReceta = sales
    .filter((sale) => !recetasConIngredientes.has(sale.recipeId))
    .reduce<{ id: string; name: string }[]>((lista, sale) => {
      if (lista.some((r) => r.id === sale.recipeId)) return lista;
      lista.push({ id: sale.recipeId, name: sale.recipe.name });
      return lista;
    }, [])
    .sort((a, b) => a.name.localeCompare(b.name));

  // Dias que el Soft tenia listos y no entraron porque ese dia ya traia ventas. El consolidador
  // los salta a proposito --no se pisa lo capturado a mano-- pero hasta ahora lo hacia callado.
  const noSeBajaron = await diasQueNoSeBajaron(user.sucursalId, todayDateInputValue());

  const edicionesPorVenta = new Map(
    ediciones.map((e) => [e.dailySaleId as string, { veces: e._count._all, ultima: e._max.createdAt }]),
  );

  const rows: SaleRow[] = sales.map((sale) => {
    const dateKey = sale.date.toISOString().slice(0, 10);
    const tickets = ticketsByRecipeDate.get(`${sale.recipeId}|${dateKey}`) ?? [];
    const edicion = edicionesPorVenta.get(sale.id);
    return {
      id: sale.id,
      recipeId: sale.recipeId,
      dateLabel: sale.date.toLocaleDateString("es-MX", { timeZone: "UTC" }),
      dateValue: sale.date.getTime(),
      dateInputValue: sale.date.toISOString().slice(0, 10),
      recipeName: sale.recipe.name,
      quantitySold: Number(sale.quantitySold),
      unitPrice: Number(sale.unitPrice),
      source: sale.source,
      tickets,
      hasRecipe: recetasConIngredientes.has(sale.recipeId),
      capturedBy: sale.createdBy?.name ?? sale.createdBy?.email ?? null,
      edits: edicion?.veces ?? 0,
      lastEditLabel: edicion?.ultima
        ? formatDateTime(edicion.ultima)
        : null,
    };
  });

  // La venta de cada dia sale de las mismas filas: una venta diaria ya trae juntos lo importado
  // y lo capturado a mano o por ticket.
  const ticketsPorDia = new Map<string, number>();
  for (const ticket of tickets) {
    const key = ticket.date.toISOString().slice(0, 10);
    ticketsPorDia.set(key, (ticketsPorDia.get(key) ?? 0) + 1);
  }

  const porDia = new Map<string, DailySalesInput>();
  for (const sale of sales) {
    const dateKey = sale.date.toISOString().slice(0, 10);
    const importe = Number(sale.quantitySold) * Number(sale.unitPrice);
    const actual = porDia.get(dateKey);
    if (actual) {
      actual.quantity += Number(sale.quantitySold);
      actual.grossTotal += importe;
      actual.dishes += 1;
    } else {
      porDia.set(dateKey, {
        dateKey,
        dateLabel: sale.date.toLocaleDateString("es-MX", {
          timeZone: "UTC",
          weekday: "long",
          day: "numeric",
          month: "long",
        }),
        quantity: Number(sale.quantitySold),
        grossTotal: importe,
        dishes: 1,
        tickets: ticketsPorDia.get(dateKey) ?? 0,
      });
    }
  }
  const dias = [...porDia.values()].sort((a, b) => b.dateKey.localeCompare(a.dateKey));

  // El dinero de cada dia. Solo se carga para quien tiene el panel de Cuentas: el resto ve la
  // venta y no se entera de a que cuentas entro, que es justo lo que pidio ese permiso.
  const verCuentas = puedeVerCuentas(user);
  const [depositosPorDia, cuentasActivas, tiposDeGastoCrudos] = verCuentas
    ? await Promise.all([
        cargarDepositos(user.organizationId, user.sucursalId, from, to),
        cargarCuentasConSaldo(user.organizationId, user.sucursalId),
        prisma.expenseCategory.findMany({
          where: { organizationId: user.organizationId },
          orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
          select: { id: true, name: true },
        }),
      ])
    : [new Map(), [], []];

  const depositos: Record<string, DepositoDelDia> = {};
  for (const [clave, deposito] of depositosPorDia) {
    depositos[clave] = {
      ventaTotal: deposito.ventaTotal,
      comision: deposito.comision,
      destinos: deposito.destinos,
      quien: deposito.quien,
    };
  }
  const cuentasParaDeposito: CuentaParaDeposito[] = cuentasActivas.map((c) => ({
    id: c.id,
    nombre: c.nombre,
    tipo: c.tipo,
    comisionPct: c.comisionPct,
    comisionCategoriaId: c.comisionCategoriaId,
  }));
  const tiposDeGasto: TipoDeGasto[] = tiposDeGastoCrudos.map((t) => ({ id: t.id, nombre: t.name }));

  // Resumen de la carga que acaba de terminar, para decirlo en esta misma pantalla en vez de
  // dejarlo en la de homologar, que ya no tiene nada que hacer.
  const resumenCarga = loteCargado
    ? await (async () => {
        const batch = await prisma.importBatch.findFirst({
          where: { id: loteCargado, sucursalId: user.sucursalId },
          select: { fileName: true },
        });
        if (!batch) return null;

        const [filas, ignoradas, conError] = await Promise.all([
          prisma.importRow.findMany({
            where: { importBatchId: loteCargado, status: "MATCHED" },
            select: { matchedRecipeId: true, date: true, quantitySold: true, unitPrice: true },
          }),
          prisma.importRow.count({ where: { importBatchId: loteCargado, status: "IGNORED" } }),
          prisma.importRow.count({ where: { importBatchId: loteCargado, status: "ERROR" } }),
        ]);

        const dias = new Set<string>();
        let piezas = 0;
        let importe = 0;
        for (const fila of filas) {
          if (fila.date) dias.add(fila.date.toISOString().slice(0, 10));
          const cantidad = Number(fila.quantitySold);
          piezas += cantidad;
          importe += cantidad * Number(fila.unitPrice);
        }

        // Que el archivo emparejara todo no quiere decir que la venta quedara escrita. Antes
        // esta tarjeta leia solo los renglones del archivo, asi que podia decir "ya quedo
        // cargada" con el total del archivo mientras en los libros habia la mitad. Ahora se
        // compara contra las ventas que de verdad existen, y si falta algo se dice.
        const esperados = new Map<string, { importe: number }>();
        for (const fila of filas) {
          if (!fila.matchedRecipeId || !fila.date) continue;
          const clave = `${fila.matchedRecipeId}|${fila.date.toISOString().slice(0, 10)}`;
          const actual = esperados.get(clave) ?? { importe: 0 };
          actual.importe += Number(fila.quantitySold) * Number(fila.unitPrice);
          esperados.set(clave, actual);
        }

        const enLibros = await prisma.dailySale.findMany({
          where: {
            sucursalId: user.sucursalId,
            recipeId: { in: [...new Set(filas.map((f) => f.matchedRecipeId).filter(Boolean) as string[])] },
            date: { in: [...dias].map((d) => new Date(`${d}T00:00:00.000Z`)) },
          },
          select: { recipeId: true, date: true },
        });
        const hay = new Set(
          enLibros.map((v) => `${v.recipeId}|${v.date.toISOString().slice(0, 10)}`),
        );

        let sinAterrizar = 0;
        let importeSinAterrizar = 0;
        for (const [clave, dato] of esperados) {
          if (hay.has(clave)) continue;
          sinAterrizar += 1;
          importeSinAterrizar += dato.importe;
        }

        return {
          fileName: batch.fileName,
          renglones: filas.length,
          piezas,
          importe,
          dias: dias.size,
          ignoradas,
          conError,
          sinAterrizar,
          importeSinAterrizar,
        };
      })()
    : null;

  const periodoQuery = `from=${toDateInputValue(from)}&to=${toDateInputValue(to)}`;

  // Nombres de archivos importados que nunca se reconocieron. Se pregunta aqui, y no solo en
  // Vinculaciones, porque esta es la pantalla donde alguien nota que le falta dinero: el aviso
  // tiene que estar donde surge la pregunta, no donde esta la respuesta.
  const pendientesDeVincular = await contarNombresPendientes(user.sucursalId);

  // El sello solo aparece donde hay de donde traer: una sucursal sin su empresa de Analytics
  // asignada no tiene nada que refrescar, y un boton que nunca funciona ensucia la pantalla.
  const hayAnalytics =
    (await prisma.analyticsEmpresa.count({
      where: { sucursalId: user.sucursalId, conexion: { activa: true } },
    })) > 0;
  const bajadaDeHoy = hayAnalytics
    ? await prisma.analyticsDescarga.findUnique({
        where: {
          sucursalId_fecha: {
            sucursalId: user.sucursalId,
            fecha: new Date(`${todayDateInputValue()}T00:00:00.000Z`),
          },
        },
        select: { bajadaEn: true, renglones: true, estado: true },
      })
    : null;

  return (
    <div className="space-y-6">
      {pendientesDeVincular > 0 && (
        <Link
          href="/sales/pendientes"
          className="flex flex-wrap items-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800 transition-colors hover:bg-amber-100"
        >
          <strong className="font-semibold">
            {pendientesDeVincular} {pendientesDeVincular === 1 ? "nombre" : "nombres"} sin
            vincular
          </strong>
          <span>
            de archivos ya importados: esas ventas no se estan contando en ningun lado.
          </span>
          <span className="font-medium underline">Ver que falta →</span>
        </Link>
      )}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-neutral-900">Ventas</h1>
          {hayAnalytics && (
            <div className="mt-1.5">
              <VentasDeHoy
                bajadoEn={
                  bajadaDeHoy && bajadaDeHoy.estado !== "ERROR"
                    ? formatDateTime(bajadaDeHoy.bajadaEn)
                    : null
                }
                platillos={bajadaDeHoy?.renglones ?? 0}
              />
            </div>
          )}
        </div>
        <div className="flex items-center gap-3">
          <Link
            href="/sales/que-se-vendio"
            className="text-sm font-medium text-neutral-700 hover:underline"
          >
            ¿Que se ha vendido?
          </Link>
          <Link
            href="/sales/combinaciones"
            className="text-sm font-medium text-neutral-700 hover:underline"
          >
            Costo por combinacion
          </Link>
          <Link href="/sales/tickets" className="text-sm text-neutral-500 hover:underline">
            Ver tickets de venta
          </Link>
          <Link href="/sales/aliases" className="text-sm text-neutral-500 hover:underline">
            Vinculaciones
          </Link>
          <Link
            href="/sales/pendientes"
            className={
              pendientesDeVincular > 0
                ? "text-sm font-medium text-amber-700 hover:underline"
                : "text-sm text-neutral-500 hover:underline"
            }
          >
            Pendientes de vincular
            {pendientesDeVincular > 0 ? ` (${pendientesDeVincular})` : ""}
          </Link>
          <a
            href="/api/export/sales-template"
            className="rounded-md border border-neutral-200 bg-white px-3.5 py-2 text-sm font-medium text-neutral-700 shadow-xs transition-colors hover:border-neutral-300 hover:bg-neutral-50"
          >
            Descargar plantilla
          </a>
          <Link
            href="/sales/import"
            className="rounded-md border border-neutral-200 bg-white px-3.5 py-2 text-sm font-medium text-neutral-700 shadow-xs transition-colors hover:border-neutral-300 hover:bg-neutral-50"
          >
            Importar desde Excel
          </Link>
          <Link
            href="/sales/new"
            className="rounded-md bg-neutral-900 px-3.5 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-neutral-800"
          >
            Registrar venta
          </Link>
        </div>
      </div>

      <div className="flex items-center gap-1 border-b border-neutral-200">
        <Link
          href={`/sales?${periodoQuery}`}
          className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium transition-colors ${
            vistaDiaria || vistaBitacora
              ? "border-transparent text-neutral-500 hover:text-neutral-800"
              : "border-neutral-900 text-neutral-900"
          }`}
        >
          Ventas por producto
        </Link>
        <Link
          href={`/sales?${periodoQuery}&vista=dia&iva=${ivaMode}`}
          className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium transition-colors ${
            vistaDiaria
              ? "border-neutral-900 text-neutral-900"
              : "border-transparent text-neutral-500 hover:text-neutral-800"
          }`}
        >
          Ventas por dia
        </Link>
        <Link
          href={`/sales?${periodoQuery}&vista=bitacora`}
          className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium transition-colors ${
            vistaBitacora
              ? "border-neutral-900 text-neutral-900"
              : "border-transparent text-neutral-500 hover:text-neutral-800"
          }`}
        >
          Bitacora
        </Link>
      </div>

      {resumenCarga && (
        <div
          className={`rounded-xl border p-4 ${
            resumenCarga.sinAterrizar > 0
              ? "border-red-300 bg-red-50"
              : "border-emerald-200 bg-emerald-50"
          }`}
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-emerald-900">
                {resumenCarga.sinAterrizar > 0
                  ? "La venta quedo cargada a medias"
                  : "La venta ya quedo cargada"}
              </p>
              <p className="mt-0.5 text-sm text-emerald-800">
                {resumenCarga.renglones.toLocaleString("es-MX")} renglones ·{" "}
                {resumenCarga.piezas.toLocaleString("es-MX", { maximumFractionDigits: 2 })} piezas
                · <b>{formatMoney(resumenCarga.importe)}</b> ·{" "}
                {resumenCarga.dias === 1 ? "1 dia" : `${resumenCarga.dias} dias`}
              </p>
              <p className="mt-0.5 text-xs text-emerald-700">
                Del archivo {resumenCarga.fileName}
                {resumenCarga.ignoradas > 0 &&
                  ` · ${resumenCarga.ignoradas} renglones ignorados por no ser platillos`}
              </p>
              {resumenCarga.conError > 0 && (
                <p className="mt-0.5 text-xs font-medium text-amber-800">
                  {resumenCarga.conError} renglones no se pudieron leer (fecha o cantidad
                  invalida) y quedaron fuera.
                </p>
              )}
              {resumenCarga.sinAterrizar > 0 && (
                <p className="mt-1 text-sm font-semibold text-red-700">
                  Ojo: {resumenCarga.sinAterrizar.toLocaleString("es-MX")}{" "}
                  {resumenCarga.sinAterrizar === 1 ? "platillo del archivo" : "platillos del archivo"}{" "}
                  no aparecen en las ventas de esta sucursal, por{" "}
                  <b>{formatMoney(resumenCarga.importeSinAterrizar)}</b>. Avisale a quien lleva el
                  sistema antes de cerrar el dia.
                </p>
              )}
            </div>
            <Link
              href={`/sales?${periodoQuery}&vista=dia&iva=${ivaMode}`}
              className="text-xs font-medium text-emerald-800 hover:underline"
            >
              Cerrar aviso
            </Link>
          </div>
        </div>
      )}

      {noSeBajaron.length > 0 && (
        <div className="rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900">
          <p className="font-medium">
            {noSeBajaron.length === 1
              ? "Un dia no se bajo del Soft porque ya tenia ventas capturadas"
              : `${noSeBajaron.length} dias no se bajaron del Soft porque ya tenian ventas capturadas`}
            .
          </p>
          <p className="mt-0.5 text-xs">
            Un dia que ya tiene ventas no se reemplaza solo, para no borrar en silencio lo que
            alguien capturo a mano. Si eso era lo que querias, no hay nada que hacer. Si no, borra
            el dia desde aqui y el Soft lo repone solo la proxima vez que alguien entre.
          </p>
          <ul className="mt-1.5 space-y-0.5 text-xs">
            {noSeBajaron.map((dia) => (
              <li key={dia.fecha}>
                <Link
                  href={`/sales?from=${dia.fecha}&to=${dia.fecha}&vista=dia&iva=${ivaMode}`}
                  className="font-medium underline underline-offset-2"
                >
                  {dia.fecha}
                </Link>{" "}
                · Fondo tiene {dia.platillos} {dia.platillos === 1 ? "platillo" : "platillos"} por{" "}
                {formatMoney(dia.importe)}
                {dia.enElSoft === null
                  ? " · del Soft no se ha bajado nada"
                  : dia.enElSoft.renglones === 0
                    ? " · el Soft lo tiene vacio"
                    : ` · el Soft dice ${dia.enElSoft.renglones} renglones por ${formatMoney(dia.enElSoft.total)}`}
              </li>
            ))}
          </ul>
        </div>
      )}

      {sinReceta.length > 0 && (
        <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
          <p className="font-medium">
            {sinReceta.length === 1
              ? "1 platillo que vendiste no tiene receta"
              : `${sinReceta.length} platillos que vendiste no tienen receta`}
            .
          </p>
          <p className="mt-0.5 text-xs">
            Sin ingredientes su costo es cero: salen como si fueran pura ganancia, no descuentan
            inventario y jalan hacia abajo el costo de todo el periodo.
          </p>
          <p className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-xs">
            {sinReceta.map((receta) => (
              <Link
                key={receta.id}
                href={`/recipes/${receta.id}`}
                className="font-medium underline underline-offset-2"
              >
                {receta.name}
              </Link>
            ))}
          </p>
        </div>
      )}

      <div className="flex flex-wrap items-end gap-3">
        <PeriodFilter from={toDateInputValue(from)} to={toDateInputValue(to)} />

        {vistaDiaria && (
          <div className="ml-auto inline-flex overflow-hidden rounded-md border border-neutral-200">
            <Link
              href={`/sales?${periodoQuery}&vista=dia&iva=con`}
              className={`px-3 py-2 text-sm font-medium transition-colors ${
                ivaMode === "con" ? "bg-neutral-900 text-white" : "bg-white text-neutral-700 hover:bg-neutral-50"
              }`}
            >
              Con IVA
            </Link>
            <Link
              href={`/sales?${periodoQuery}&vista=dia&iva=sin`}
              className={`px-3 py-2 text-sm font-medium transition-colors ${
                ivaMode === "sin" ? "bg-neutral-900 text-white" : "bg-white text-neutral-700 hover:bg-neutral-50"
              }`}
            >
              Sin IVA
            </Link>
          </div>
        )}
      </div>

      {vistaBitacora ? (
        <div className="space-y-4">
          <DeletedDaysPanel days={diasBorrados} />
          <SalesLogTable rows={bitacoraRows} />
        </div>
      ) : vistaDiaria ? (
        <DailySalesTable
          days={dias}
          iva={ivaMode}
          ivaRate={salesIvaRate}
          depositos={depositos}
          cuentas={cuentasParaDeposito}
          tiposDeGasto={tiposDeGasto}
          puedeCuentas={verCuentas}
        />
      ) : (
        <>
          {recipes.length === 0 && (
            <p className="text-sm text-neutral-500">
              Todavia no tienes platillos de menu. Marca una receta como &quot;platillo de
              menu&quot; para que aparezca aqui.
            </p>
          )}

          <SalesManager
            recipes={recipes.map((r) => ({
              id: r.id,
              name: r.name,
              sellingPrice: r.sellingPrice ? r.sellingPrice.toString() : null,
            }))}
            rows={rows}
          />
        </>
      )}
    </div>
  );
}
