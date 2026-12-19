import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { formatMoney } from "@/lib/format";
import { monthStartDateInputValue, todayDateInputValue } from "@/lib/date-inputs";
import {
  hasAnyExpenseInvoiceFilter,
  loadExpenseInvoices,
  type ExpenseInvoiceFilters,
} from "@/lib/gastos/facturas";
import ExpensesShell from "./ExpensesShell";
import ExpenseInvoicesTable from "./ExpenseInvoicesTable";
import ExpensesTable, { type ExpenseRow } from "./ExpensesTable";

function toDateInputValue(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function readParam(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

export default async function ExpensesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const user = await requireSucursalContext();

  if (readParam(params.tab) === "facturas") {
    const filters: ExpenseInvoiceFilters = {
      search: readParam(params.q),
      dateFrom: readParam(params.from),
      dateTo: readParam(params.to),
      supplier: readParam(params.supplier),
    };
    // Sin filtros y sin haber tocado nada: el mes en curso, igual que en Compras. En cuanto se
    // usa cualquier filtro se respeta tal cual, para poder buscar en todo el historial.
    const touched = readParam(params.touched) === "1";
    const isDefaultMonth = !touched && !hasAnyExpenseInvoiceFilter(filters);
    const monthStart = monthStartDateInputValue();
    const today = todayDateInputValue();
    const effectiveFilters = isDefaultMonth
      ? { ...filters, dateFrom: monthStart, dateTo: today }
      : filters;

    const resumen = await loadExpenseInvoices(user.sucursalId, effectiveFilters);

    return (
      <ExpensesShell tab="facturas">
        <ExpenseInvoicesTable
          rows={resumen.rows}
          bySupplier={resumen.bySupplier}
          invoiceCount={resumen.invoiceCount}
          desglose={resumen.desglose}
          supplierOptions={resumen.supplierOptions}
          filters={filters}
          isDefaultMonth={isDefaultMonth}
          defaultFrom={monthStart}
          defaultTo={today}
        />
      </ExpensesShell>
    );
  }

  const now = new Date();
  const defaultFrom = new Date(Date.UTC(now.getFullYear(), now.getMonth(), 1));
  const defaultTo = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  const fromParam = readParam(params.from);
  const toParam = readParam(params.to);
  const from = fromParam ? new Date(`${fromParam}T00:00:00Z`) : defaultFrom;
  const to = toParam ? new Date(`${toParam}T00:00:00Z`) : defaultTo;

  const expenses = await prisma.expense.findMany({
    where: { sucursalId: user.sucursalId, date: { gte: from, lte: to } },
    orderBy: [{ date: "desc" }, { createdAt: "desc" }],
    include: {
      category: { select: { name: true } },
      supplier: { select: { name: true } },
      createdBy: { select: { name: true, email: true } },
      pago: { select: { account: { select: { name: true } } } },
    },
  });

  const rows: ExpenseRow[] = expenses.map((expense) => ({
    id: expense.id,
    dateLabel: expense.date.toLocaleDateString("es-MX", { timeZone: "UTC" }),
    dateValue: expense.date.getTime(),
    categoryName: expense.category?.name ?? null,
    concept: expense.concept,
    supplierName: expense.supplier?.name ?? null,
    invoiceFolio: expense.invoiceFolio,
    amount: Number(expense.amount),
    ivaRate: Number(expense.ivaRate),
    capturedBy: expense.createdBy?.name ?? expense.createdBy?.email ?? null,
    comment: expense.comment,
    cuenta: expense.pago?.account.name ?? null,
  }));

  const total = rows.reduce((sum, row) => sum + row.amount, 0);

  return (
    <ExpensesShell tab="conceptos">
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
          <p className="text-xs font-medium text-neutral-500">Total del periodo</p>
          <p className="text-2xl font-semibold tracking-tight text-neutral-900">
            {formatMoney(total)}
          </p>
        </div>
      </form>

      <ExpensesTable rows={rows} />
    </ExpensesShell>
  );
}
