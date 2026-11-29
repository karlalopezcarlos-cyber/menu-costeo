import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { listSuppliersForCapture } from "@/lib/suppliers";
import { cargarListaDeProveedor, presentacionesDe } from "@/lib/orders/lista-proveedor";
import { tomorrowDateInputValue } from "@/lib/date-inputs";
import type { UnitValue } from "@/lib/units";
import PedidoPorProveedor, { type ProductoDelCatalogo } from "./PedidoPorProveedor";

/**
 * Pedir sin pasar por inventario.
 *
 * Proyeccion arma el pedido a partir de lo que falta contra un inventario contado, y eso sirve
 * cuando hay inventario al dia. La mayor parte de los pedidos no son asi: son los mismos
 * veinte productos al mismo proveedor cada semana, y el chef ya sabe que pedir. Esta pantalla
 * es para eso -- elegir proveedor y que la lista salga sola -- sin obligar a contar antes.
 */
export default async function PedidoPorProveedorPage({
  searchParams,
}: {
  searchParams: Promise<{ proveedor?: string }>;
}) {
  const { proveedor } = await searchParams;
  const user = await requireSucursalContext();

  const [suppliers, sucursal] = await Promise.all([
    listSuppliersForCapture(user.organizationId),
    prisma.sucursal.findUnique({
      where: { id: user.sucursalId },
      select: {
        name: true,
        defaultDeliverToName: true,
        defaultDeliveryWindow: true,
        defaultShippingMethod: true,
      },
    }),
  ]);

  const supplierId = proveedor && suppliers.some((s) => s.id === proveedor) ? proveedor : null;

  const [lista, supplier, productos] = await Promise.all([
    supplierId
      ? cargarListaDeProveedor(user.organizationId, user.sucursalId, supplierId)
      : Promise.resolve({ sugerencias: [], origen: "vacio" as const }),
    supplierId
      ? prisma.supplier.findUnique({
          where: { id: supplierId },
          select: { name: true, paymentMethod: true, creditDays: true },
        })
      : Promise.resolve(null),
    prisma.product.findMany({
      where: {
        organizationId: user.organizationId,
        archivedAt: null,
        isProcessed: false,
        category: { isExpense: false },
      },
      orderBy: { name: "asc" },
      include: { presentations: true },
    }),
  ]);

  const catalogo: ProductoDelCatalogo[] = productos.map((p) => ({
    id: p.id,
    nombre: p.name,
    baseUnit: p.baseUnit as UnitValue,
    presentaciones: presentacionesDe(p),
  }));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-neutral-200 pb-5">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-brand-500">Compras</p>
          <div className="mt-1.5 flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-semibold tracking-tight text-neutral-900">
              Pedido a proveedor
            </h1>
            {/* La sucursal, a la vista y no solo en el selector de la barra: la lista que sale
                abajo es la de esta sucursal y la mercancia se entrega aqui. Pedir con la
                sucursal equivocada seleccionada no se nota hasta que llega el camion. */}
            <span className="rounded-md bg-neutral-900 px-2.5 py-1 text-xs font-semibold uppercase tracking-wider text-brand-400">
              {sucursal?.name ?? ""}
            </span>
          </div>
          <p className="mt-1 max-w-3xl text-sm text-neutral-500">
            Se pide para <strong className="font-medium text-neutral-700">{sucursal?.name}</strong>
            , que es donde se entrega. Elige el proveedor y la app te pone lo que sueles pedirle,
            con la cantidad de la ultima vez. Quita lo que no toque, agrega lo que falte, y la
            lista se queda guardada para la proxima.
          </p>
        </div>
        <Link href="/orders" className="text-sm text-neutral-500 hover:underline">
          Volver a Pedidos
        </Link>
      </div>

      <PedidoPorProveedor
        proveedores={suppliers.map((s) => ({ id: s.id, nombre: s.name }))}
        supplierId={supplierId}
        nombreProveedor={supplier?.name ?? null}
        sugerencias={lista.sugerencias.map((s) => ({ ...s, ultimaVez: s.ultimaVez?.toISOString() ?? null }))}
        origen={lista.origen}
        catalogo={catalogo}
        manana={tomorrowDateInputValue()}
        valoresPorOmision={{
          entregarA: sucursal?.defaultDeliverToName ?? "",
          horario: sucursal?.defaultDeliveryWindow ?? "",
          embarque: sucursal?.defaultShippingMethod ?? "",
          formaDePago: supplier?.paymentMethod ?? (supplier?.creditDays ? "Credito" : ""),
        }}
      />
    </div>
  );
}
