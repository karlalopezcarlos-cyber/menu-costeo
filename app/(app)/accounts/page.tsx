import { prisma } from "@/lib/prisma";
import { requireCuentas } from "@/lib/cuentas/acceso";
import { cargarCuentasConSaldo } from "@/lib/cuentas/cuentas";
import { cargarBitacoraDeCuentas } from "@/lib/cuentas/bitacora";
import { formatMoney } from "@/lib/format";
import AccountsShell, { type BitacoraFila } from "./AccountsShell";

export default async function AccountsPage() {
  const user = await requireCuentas();

  const cuentas = await cargarCuentasConSaldo(user.organizationId, user.sucursalId, {
    incluirArchivadas: true,
  });
  const [bitacora, sucursal] = await Promise.all([
    cargarBitacoraDeCuentas(user.organizationId, cuentas.map((c) => c.id), 200),
    prisma.sucursal.findUnique({ where: { id: user.sucursalId }, select: { name: true } }),
  ]);

  const activas = cuentas.filter((c) => c.activa);
  const total = activas.reduce((suma, c) => suma + c.saldo, 0);
  const efectivo = activas.filter((c) => c.tipo === "EFECTIVO").reduce((s, c) => s + c.saldo, 0);
  const porConciliar = activas.reduce((s, c) => s + c.sinConciliar, 0);

  const filas: BitacoraFila[] = bitacora.map((b) => ({
    id: b.id,
    cuenta: b.cuenta,
    mensaje: b.mensaje,
    quien: b.quien,
    cuando: b.cuando.toLocaleString("es-MX", {
      timeZone: "America/Mexico_City",
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }),
  }));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-neutral-200 pb-5">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-brand-500">Dinero</p>
          <h1 className="mt-1.5 text-2xl font-semibold tracking-tight text-neutral-900">Cuentas</h1>
          <p className="mt-1 max-w-3xl text-sm text-neutral-500">
            Donde vive el dinero: la caja de efectivo y las cuentas de banco. Aqui entra lo que
            se vende, sale lo que se paga y se traspasa entre una y otra. Cada movimiento queda
            con nombre y hora en la bitacora.
          </p>
        </div>
        <div className="text-right">
          <p className="text-xs font-medium text-neutral-500">Total en cuentas</p>
          <p className="text-2xl font-semibold tracking-tight text-neutral-900 tabular-nums">
            {formatMoney(total)}
          </p>
          <p className="text-xs text-neutral-500">
            {formatMoney(efectivo)} en efectivo
            {porConciliar > 0 ? ` · ${porConciliar} sin conciliar` : ""}
          </p>
        </div>
      </div>

      <AccountsShell
        cuentas={cuentas}
        bitacora={filas}
        sucursalNombre={sucursal?.name ?? "esta sucursal"}
      />
    </div>
  );
}
