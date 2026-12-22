import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { formatMoney } from "@/lib/format";
import DeleteCountButton from "./DeleteCountButton";
import InventoryTabs from "./InventoryTabs";
import NuevoConteoForm from "./NuevoConteoForm";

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

      <NuevoConteoForm />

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
