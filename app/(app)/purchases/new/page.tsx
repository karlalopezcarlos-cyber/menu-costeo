import Link from "next/link";
import { cookies } from "next/headers";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { computeUnitCost, type UnitValue } from "@/lib/units";
import { formatOrderFolio } from "@/lib/orders/folio";
import { formatPurchaseFolio } from "@/lib/purchases/folio";
import { listSuppliersForCapture } from "@/lib/suppliers";
import PurchaseForm, { type PendingOrderOption } from "./PurchaseForm";

export default async function NewPurchasePage({
  searchParams,
}: {
  searchParams: Promise<{ pedido?: string }>;
}) {
  const { pedido } = await searchParams;
  const user = await requireSucursalContext();
  // Si quien captura teclea los montos con IVA incluido. Se lee aqui y no en el navegador
  // para que el formulario salga en el modo correcto desde el primer pintado.
  const capturaConIva = (await cookies()).get("comprasConIva")?.value === "1";

  const [organization, products, suppliers, recentPurchases, openOrders] = await Promise.all([
    prisma.organization.findUniqueOrThrow({
      where: { id: user.organizationId },
      select: { nextPurchaseFolio: true },
    }),
    prisma.product.findMany({
      where: {
        organizationId: user.organizationId,
        archivedAt: null,
        isProcessed: false,
        // Lo que es gasto se captura en Gastos, no aqui: una compra lleva cantidad, unidad y
        // entra al kardex, y la renta no tiene nada de eso.
        OR: [{ categoryId: null }, { category: { isExpense: false } }],
      },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        baseUnit: true,
        yieldPercentage: true,
        ivaRate: true,
        iepsRate: true,
        presentationUnitLabel: true,
        presentationUnitQty: true,
        presentations: true,
      },
    }),
    listSuppliersForCapture(user.organizationId),
    // De aqui sale una sola cosa: la ULTIMA compra de cada producto, para sugerir presentacion y
    // precio, y para eso se lee el historico completo de la sucursal y se descarta casi todo.
    //
    // Se probo resolverlo con `distinct: ["productId"]` y NO sirve: Prisma no lo traduce a
    // DISTINCT ON, lo resuelve en memoria, asi que la base manda los mismos renglones. Bajarlo de
    // verdad pide SQL a mano, y son unos 40 KB por carga de esta pantalla: no paga la deuda de
    // meter una consulta cruda aqui. Si algun dia esta tabla crece de veras, ese es el cambio.
    prisma.purchase.findMany({
      where: { sucursalId: user.sucursalId },
      orderBy: [{ purchaseDate: "desc" }, { createdAt: "desc" }],
      select: {
        productId: true,
        presentationLabel: true,
        presentationQty: true,
        presentationUnit: true,
        totalPrice: true,
      },
    }),
    prisma.purchaseOrder.findMany({
      where: { sucursalId: user.sucursalId, status: "OPEN" },
      orderBy: { folio: "desc" },
      include: {
        items: true,
        supplier: { select: { name: true } },
      },
    }),
  ]);

  const pendingOrders: PendingOrderOption[] = openOrders
    .map((order) => ({
      id: order.id,
      folioLabel: formatOrderFolio(order.folio),
      supplierId: order.supplierId,
      supplierName: order.supplier?.name ?? null,
      items: order.items
        .map((item) => ({
          productId: item.productId,
          presentationLabel: item.presentationLabel,
          pending: Math.max(
            Number(item.quantity) - (item.receivedQuantity != null ? Number(item.receivedQuantity) : 0),
            0,
          ),
        }))
        .filter((item) => item.pending > 0),
    }))
    .filter((order) => order.items.length > 0);

  const baseUnitByProductId = new Map(products.map((p) => [p.id, p.baseUnit as UnitValue]));

  const lastPurchaseByProduct: Record<
    string,
    { label: string; qty: string; unit: UnitValue; totalPrice: string; unitCostBase: string | null }
  > = {};
  for (const purchase of recentPurchases) {
    if (lastPurchaseByProduct[purchase.productId]) continue;
    const baseUnit = baseUnitByProductId.get(purchase.productId);
    let unitCostBase: string | null = null;
    if (baseUnit) {
      try {
        unitCostBase = computeUnitCost(
          purchase.totalPrice,
          purchase.presentationQty,
          purchase.presentationUnit as UnitValue,
          baseUnit,
        ).toString();
      } catch {
        unitCostBase = null;
      }
    }
    lastPurchaseByProduct[purchase.productId] = {
      label: purchase.presentationLabel,
      qty: purchase.presentationQty.toString(),
      unit: purchase.presentationUnit as UnitValue,
      totalPrice: purchase.totalPrice.toString(),
      unitCostBase,
    };
  }

  return (
    <div className="max-w-5xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight text-neutral-900">Registrar compra</h1>
        <Link
          href="/purchases/import"
          className="rounded-md border border-neutral-200 bg-white px-3.5 py-2 text-sm font-medium text-neutral-700 shadow-xs transition-colors hover:border-neutral-300 hover:bg-neutral-50"
        >
          Subir XML o foto
        </Link>
      </div>
      {products.length === 0 ? (
        <p className="text-sm text-neutral-500">
          Primero agrega al menos un producto en el catalogo.
        </p>
      ) : (
        <PurchaseForm
      suggestedFolio={formatPurchaseFolio(organization.nextPurchaseFolio)}
          products={products.map((p) => ({
            ...p,
            baseUnit: p.baseUnit as UnitValue,
            yieldPercentage: p.yieldPercentage.toString(),
            ivaRate: p.ivaRate.toString(),
            iepsRate: p.iepsRate.toString(),
            presentationUnitQty: p.presentationUnitQty ? p.presentationUnitQty.toString() : null,
            presentations: p.presentations.map((pres) => ({
              id: pres.id,
              label: pres.label,
              quantity: pres.quantity.toString(),
              unit: pres.unit as UnitValue,
            })),
          }))}
          suppliers={suppliers}
          lastPurchaseByProduct={lastPurchaseByProduct}
          pendingOrders={pendingOrders}
          initialPedidoId={pedido ?? ""}
          capturaConIvaInicial={capturaConIva}
        />
      )}
    </div>
  );
}
