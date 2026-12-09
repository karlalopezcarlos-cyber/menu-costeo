import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requireCuentas } from "@/lib/cuentas/acceso";
import { cargarCuentasConSaldo, cuentasVisibles, saldoDeCuentaAlDia } from "@/lib/cuentas/cuentas";
import { todayDateInputValue } from "@/lib/date-inputs";
import { cargarBitacoraDeCuentas } from "@/lib/cuentas/bitacora";
import { formatMoney } from "@/lib/format";
import MovementsManager, { type MovimientoFila } from "./MovementsManager";

export default async function AccountPage({
  params,
  searchParams,
}: {
  params: Promise<{ accountId: string }>;
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const { accountId } = await params;
  const filtros = await searchParams;
  const user = await requireCuentas();

  const cuenta = await prisma.account.findFirst({
    where: { id: accountId, ...cuentasVisibles(user.organizationId, user.sucursalId) },
    select: {
      id: true,
      name: true,
      kind: true,
      bank: true,
      last4: true,
      sucursalId: true,
      isActive: true,
      openingBalance: true,
      openingDate: true,
      sucursal: { select: { name: true } },
    },
  });
  if (!cuenta) notFound();

  // El periodo por omision es el mes en curso, igual que en Gastos.
  const hoy = new Date();
  const desdePorOmision = new Date(Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth(), 1));
  const hastaPorOmision = new Date(Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth(), hoy.getUTCDate()));
  const desde = filtros.from ? new Date(`${filtros.from}T00:00:00Z`) : desdePorOmision;
  const hasta = filtros.to ? new Date(`${filtros.to}T00:00:00Z`) : hastaPorOmision;

  const [movimientos, saldos, bitacora] = await Promise.all([
    prisma.accountMovement.findMany({
      where: { accountId, date: { gte: desde, lte: hasta } },
      orderBy: [{ date: "desc" }, { createdAt: "desc" }],
      take: 500,
      select: {
        id: true,
        date: true,
        direction: true,
        amount: true,
        origin: true,
        concept: true,
        note: true,
        reconciledAt: true,
        createdAt: true,
        createdBy: { select: { name: true, email: true } },
        sucursal: { select: { name: true } },
      },
    }),
    cargarCuentasConSaldo(user.organizationId, user.sucursalId, { incluirArchivadas: true }),
    cargarBitacoraDeCuentas(user.organizationId, [accountId], 120),
  ]);

  const saldo = saldos.find((s) => s.id === accountId);

  // El saldo AL DIA DE HOY, que no siempre es el de la tarjeta de arriba: esa suma todos los
  // movimientos, incluidos los que estan fechados adelante. Para ajustar hay que comparar
  // contra lo que deberia haber hoy, o la diferencia sale cargada con dinero que todavia no
  // se mueve.
  const saldoDeHoy = await saldoDeCuentaAlDia(accountId, new Date(`${todayDateInputValue()}T00:00:00.000Z`));

  const filas: MovimientoFila[] = movimientos.map((m) => ({
    id: m.id,
    fecha: m.date.toLocaleDateString("es-MX", { timeZone: "UTC", day: "2-digit", month: "short" }),
    entra: m.direction === "INGRESO",
    monto: Number(m.amount),
    origen: m.origin,
    concepto: m.concept,
    nota: m.note,
    conciliado: m.reconciledAt !== null,
    quien: m.createdBy?.name?.trim() || m.createdBy?.email || "—",
    // Solo aparece en las cuentas de la empresa, donde depositan las dos sucursales.
    sucursal: cuenta.sucursalId ? null : (m.sucursal?.name ?? null),
  }));

  const entradas = filas.filter((f) => f.entra).reduce((s, f) => s + f.monto, 0);
  const salidas = filas.filter((f) => !f.entra).reduce((s, f) => s + f.monto, 0);

  return (
    <div className="space-y-6">
      <div className="space-y-4 border-b border-neutral-200 pb-5">
        <Link href="/accounts" className="text-xs font-medium text-neutral-500 hover:text-neutral-800">
          ← Cuentas
        </Link>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-neutral-900">{cuenta.name}</h1>
            <p className="mt-1 text-sm text-neutral-500">
              {cuenta.kind === "EFECTIVO" ? "Efectivo" : cuenta.bank ? `Banco · ${cuenta.bank}` : "Banco"}
              {cuenta.last4 ? ` ****${cuenta.last4}` : ""} ·{" "}
              {cuenta.sucursalId ? (cuenta.sucursal?.name ?? "Sucursal") : "Toda la empresa"}
              {!cuenta.isActive ? " · archivada" : ""}
            </p>
          </div>
          <div className="text-right">
            <p className="text-xs font-medium text-neutral-500">Saldo</p>
            <p className="text-2xl font-semibold tracking-tight text-neutral-900 tabular-nums">
              {formatMoney(saldo?.saldo ?? 0)}
            </p>
            <p className="text-xs text-neutral-500">
              {formatMoney(saldo?.saldoConciliado ?? 0)} conciliado
              {(saldo?.sinConciliar ?? 0) > 0 ? ` · ${saldo?.sinConciliar} sin conciliar` : ""}
            </p>
            {/* De que esta hecho ese numero. Sin esto, una cuenta con saldo inicial y nada
                conciliado muestra el inicial y se lee como una conciliacion que no se quito. */}
            {Number(cuenta.openingBalance) !== 0 && (
              <p className="text-[11px] text-neutral-400">
                {(saldo?.conciliados ?? 0) === 0
                  ? "es el saldo inicial: todavia no hay ningun movimiento conciliado"
                  : "incluye el saldo inicial"}
              </p>
            )}
          </div>
        </div>
      </div>

      <MovementsManager
        cuentaId={cuenta.id}
        cuentaActiva={cuenta.isActive}
        movimientos={filas}
        desde={desde.toISOString().slice(0, 10)}
        hasta={hasta.toISOString().slice(0, 10)}
        entradas={entradas}
        salidas={salidas}
        saldoInicial={Number(cuenta.openingBalance)}
            saldoActual={saldoDeHoy}
        desdeCuando={cuenta.openingDate.toLocaleDateString("es-MX", { timeZone: "UTC" })}
        bitacora={bitacora.map((b) => ({
          id: b.id,
          mensaje: b.mensaje,
          quien: b.quien,
          cuando: b.cuando.toLocaleString("es-MX", {
            timeZone: "America/Mexico_City",
            day: "2-digit",
            month: "short",
            hour: "2-digit",
            minute: "2-digit",
          }),
        }))}
      />
    </div>
  );
}
