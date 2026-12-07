import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { formatMoney } from "@/lib/format";
import OtrosIngresosTable, { type OtroIngresoRow } from "./OtrosIngresosTable";

function toDateInputValue(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export default async function OtrosIngresosPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const params = await searchParams;
  const user = await requireSucursalContext();

  const now = new Date();
  const defaultFrom = new Date(Date.UTC(now.getFullYear(), now.getMonth(), 1));
  const defaultTo = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  const from = params.from ? new Date(`${params.from}T00:00:00Z`) : defaultFrom;
  const to = params.to ? new Date(`${params.to}T00:00:00Z`) : defaultTo;

  const ingresos = await prisma.otroIngreso.findMany({
    where: { sucursalId: user.sucursalId, date: { gte: from, lte: to } },
    orderBy: [{ date: "desc" }, { createdAt: "desc" }],
    include: {
      costGroup: { select: { name: true } },
      createdBy: { select: { name: true, email: true } },
      deposito: { select: { reconciledAt: true, account: { select: { name: true } } } },
    },
  });

  const rows: OtroIngresoRow[] = ingresos.map((ingreso) => ({
    id: ingreso.id,
    dateLabel: ingreso.date.toLocaleDateString("es-MX", { timeZone: "UTC" }),
    concept: ingreso.concept,
    grupo: ingreso.costGroup?.name ?? null,
    invoiceFolio: ingreso.invoiceFolio,
    amount: Number(ingreso.amount),
    ivaRate: Number(ingreso.ivaRate),
    cuenta: ingreso.deposito?.account.name ?? null,
    conciliado: ingreso.deposito?.reconciledAt != null,
    capturedBy: ingreso.createdBy?.name ?? ingreso.createdBy?.email ?? null,
    comment: ingreso.comment,
  }));

  const total = rows.reduce((sum, row) => sum + row.amount, 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-neutral-200 pb-5">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-brand-500">
            Ventas
          </p>
          <h1 className="mt-1.5 text-2xl font-semibold tracking-tight text-neutral-900">
            Otros ingresos
          </h1>
          <p className="mt-1 max-w-3xl text-sm text-neutral-500">
            Dinero que entra y no viene de vender de comer: la renta de un local, el aceite usado,
            un reembolso, una comision. Se le asigna un grupo igual que a una venta y sale en su
            propio renglon del Estado de Resultados, debajo de la utilidad.
          </p>
        </div>
        <Link
          href="/otros-ingresos/new"
          className="rounded-md bg-neutral-900 px-3.5 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-neutral-800"
        >
          Registrar otro ingreso
        </Link>
      </div>

      <form className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <label htmlFor="from" className="text-sm font-medium text-neutral-700">
            Desde
          </label>
          <input
            id="from"
            name="from"
            type="date"
            defaultValue={toDateInputValue(from)}
            className="rounded-md border border-neutral-200 px-3 py-2 text-sm"
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="to" className="text-sm font-medium text-neutral-700">
            Hasta
          </label>
          <input
            id="to"
            name="to"
            type="date"
            defaultValue={toDateInputValue(to)}
            className="rounded-md border border-neutral-200 px-3 py-2 text-sm"
          />
        </div>
        <button
          type="submit"
          className="rounded-md border border-neutral-200 bg-white px-3.5 py-2 text-sm font-medium text-neutral-700 shadow-xs transition-colors hover:border-neutral-300 hover:bg-neutral-50"
        >
          Ver
        </button>
        <div className="ml-auto text-right">
          <p className="text-xs font-medium text-neutral-500">Total del periodo, sin IVA</p>
          <p className="text-2xl font-semibold tracking-tight text-neutral-900">
            {formatMoney(total)}
          </p>
        </div>
      </form>

      <OtrosIngresosTable rows={rows} />
    </div>
  );
}
