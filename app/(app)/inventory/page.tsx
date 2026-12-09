import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { createInventoryCount } from "./actions";
import { formatMoney } from "@/lib/format";
import DeleteCountButton from "./DeleteCountButton";
import InventoryTabs from "./InventoryTabs";

function toDateInputValue(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export default async function InventoryPage() {
  const user = await requireSucursalContext();

  const counts = await prisma.inventoryCount.findMany({
    where: { sucursalId: user.sucursalId },
    orderBy: { date: "desc" },
    include: { items: true },
  });

  const rows = counts.map((count) => {
    const totalValue = count.items.reduce(
      (sum, item) => sum + Number(item.quantity) * Number(item.unitCost),
      0,
    );
    return {
      id: count.id,
      dateLabel: count.date.toLocaleDateString("es-MX", { timeZone: "UTC" }),
      itemCount: count.items.length,
      totalValue,
    };
  });

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-neutral-900">Inventario</h1>
          <div className="mt-3">
            <InventoryTabs activa="conteos" />
          </div>
        </div>
        <div className="flex items-center gap-3">
          <a
            href="/api/export/inventory-count-template"
            className="rounded-md border border-neutral-200 bg-white px-3.5 py-2 text-sm font-medium text-neutral-700 shadow-xs transition-colors hover:border-neutral-300 hover:bg-neutral-50"
          >
            Formato para contar
          </a>
          <Link href="/orders/new" className="text-sm text-neutral-500 hover:underline">
            Ver pedido sugerido
          </Link>
        </div>
      </div>

      <form
        action={createInventoryCount}
        className="flex items-end gap-3 rounded-xl border border-neutral-200 bg-white shadow-sm p-4"
      >
        <div className="space-y-1">
          <label htmlFor="date" className="text-sm font-medium text-neutral-700">
            Fecha del conteo
          </label>
          <input
            id="date"
            name="date"
            type="date"
            required
            defaultValue={toDateInputValue(new Date())}
            className="rounded-md border border-neutral-200 px-3 py-2 text-sm"
          />
        </div>
        <button
          type="submit"
          className="rounded-md bg-neutral-900 px-3.5 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-neutral-800"
        >
          Nuevo conteo
        </button>
      </form>

      <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-sm">
        <table className="w-full text-sm">
          <thead className="border-b border-neutral-200 bg-neutral-50 text-left text-neutral-500">
            <tr>
              <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">Fecha</th>
              <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">Productos contados</th>
              <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">Valor de inventario</th>
              <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]"></th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={4} className="px-4 py-6 text-center text-neutral-400">
                  Todavia no hay conteos de inventario.
                </td>
              </tr>
            )}
            {rows.map((row) => (
              <tr key={row.id} className="border-t border-neutral-100 transition-colors hover:bg-neutral-50">
                <td className="px-4 py-3">
                  <Link href={`/inventory/${row.id}`} className="hover:underline">
                    {row.dateLabel}
                  </Link>
                </td>
                <td className="px-4 py-3 text-neutral-500">{row.itemCount}</td>
                <td className="px-4 py-3 font-medium">{formatMoney(row.totalValue)}</td>
                <td className="px-4 py-3 text-right">
                  <DeleteCountButton countId={row.id} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
