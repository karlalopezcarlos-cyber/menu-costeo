import Link from "next/link";

/** Encabezado y pestanas, compartidos por las dos vistas de Gastos. Igual que en Compras. */
export default function ExpensesShell({
  tab,
  children,
}: {
  tab: "conceptos" | "facturas";
  children: React.ReactNode;
}) {
  const tabs = [
    { key: "conceptos", label: "Por concepto", href: "/expenses" },
    { key: "facturas", label: "Por factura", href: "/expenses?tab=facturas" },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-brand-500">Compras</p>
          <h1 className="mt-1.5 text-2xl font-semibold tracking-tight text-neutral-900">Gastos</h1>
          <p className="mt-1 max-w-3xl text-sm text-neutral-500">
            Lo que se paga para operar y no pasa por el almacen: renta, luz, nomina,
            mantenimiento, publicidad. No son productos, no se inventarian y no entran al costo
            de ventas; salen en su propio renglon del Estado de Resultados.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Link
            href="/settings/expense-categories"
            className="text-sm font-medium text-neutral-500 transition-colors hover:text-brand-600"
          >
            Tipos de gasto
          </Link>
          <Link
            href="/expenses/new"
            className="rounded-md bg-neutral-900 px-3.5 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-neutral-800"
          >
            Registrar gasto
          </Link>
        </div>
      </div>

      <nav className="flex gap-4 border-b border-neutral-200 text-sm">
        {tabs.map((item) =>
          item.key === tab ? (
            <span
              key={item.key}
              className="border-b-2 border-neutral-900 pb-2 font-medium text-neutral-900"
            >
              {item.label}
            </span>
          ) : (
            <Link
              key={item.key}
              href={item.href}
              className="pb-2 text-neutral-500 transition-colors hover:text-neutral-900"
            >
              {item.label}
            </Link>
          ),
        )}
      </nav>

      {children}
    </div>
  );
}
