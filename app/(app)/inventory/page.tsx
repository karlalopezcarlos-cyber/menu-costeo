import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { formatMoney } from "@/lib/format";
import DeleteCountButton from "./DeleteCountButton";
import InventoryTabs from "./InventoryTabs";
import NuevoConteoForm from "./NuevoConteoForm";
import { almacenesAlCapturar } from "@/lib/almacenes/captura";
import { dondeLosAlmacenesVisibles } from "@/lib/almacenes/lectura";
import { almacenesVisibles } from "@/lib/almacenes/permiso";

export default async function InventoryPage() {
  const user = await requireSucursalContext();
  const visibles = almacenesVisibles(user);

  // Quien solo ve la barra solo ve las hojas de la barra. Sin esto podria abrir el conteo de
  // la panaderia desde la lista aunque el filtro de Existencias ya no se lo ensene.
  const deSusAlmacenes = await dondeLosAlmacenesVisibles(
    user.organizationId,
    user.sucursalId,
    visibles,
  );

  const [counts, { almacenes }] = await Promise.all([
    prisma.inventoryCount.findMany({
      where: { sucursalId: user.sucursalId, AND: [deSusAlmacenes] },
      orderBy: { date: "desc" },
      include: { items: true, warehouse: { select: { name: true } } },
    }),
    almacenesAlCapturar(user.organizationId, user.sucursalId, undefined, visibles),
  ]);

  const rows = counts.map((count) => {
    const totalValue = count.items.reduce(
      (sum, item) => sum + Number(item.quantity) * Number(item.unitCost),
      0,
    );
    return {
      id: count.id,
      dateLabel: count.date.toLocaleDateString("es-MX", { timeZone: "UTC" }),
      almacenNombre: count.warehouse?.name ?? null,
      itemCount: count.items.length,
      totalValue,
    };
  });

  // El almacen solo se muestra donde significa algo. En una sucursal que no los usa, una
  // columna que dice "Sin almacen" en cada renglon es ruido puro.
  const hayAlmacenes = almacenes.length > 0;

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

      <NuevoConteoForm almacenes={almacenes} />

      <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-sm">
        <table className="w-full text-sm">
          <thead className="border-b border-neutral-200 bg-neutral-50 text-left text-neutral-500">
            <tr>
              <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">Fecha</th>
              {hayAlmacenes && (
                <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">Almacen</th>
              )}
              <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">Productos contados</th>
              <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">Valor de inventario</th>
              <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]"></th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={hayAlmacenes ? 5 : 4} className="px-4 py-6 text-center text-neutral-400">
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
                {hayAlmacenes && (
                  <td className="px-4 py-3 text-neutral-500">
                    {/* Los conteos de antes de los almacenes no dicen de cual son, y decir
                        "Operacion" por ellos seria inventarlo: lo que se sabe es que se leen
                        como del almacen por omision, no que se haya contado ahi. */}
                    {row.almacenNombre ?? <span className="text-neutral-300">Sin almacen</span>}
                  </td>
                )}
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
