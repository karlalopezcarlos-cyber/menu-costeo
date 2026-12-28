import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { almacenesAlCapturar } from "@/lib/almacenes/captura";
import { almacenesVisibles } from "@/lib/almacenes/permiso";
import { getSucursalProductCosts } from "@/lib/costing";
import { listSuppliersForCapture } from "@/lib/suppliers";
import { formatBonificacionFolio } from "@/lib/bonificaciones/folio";
import { type UnitValue } from "@/lib/units";
import BonificacionForm from "./BonificacionForm";

export default async function NuevaBonificacionPage() {
  const user = await requireSucursalContext();
  const visibles = almacenesVisibles(user);

  const [organization, products, suppliers, { almacenes }] = await Promise.all([
    prisma.organization.findUniqueOrThrow({
      where: { id: user.organizationId },
      select: { nextBonificacionFolio: true },
    }),
    prisma.product.findMany({
      where: {
        organizationId: user.organizationId,
        archivedAt: null,
        isProcessed: false,
        // Lo que es gasto no se bonifica: un regalo de renta o de nomina no existe, y esos
        // productos no entran al kardex. Mismo recorte que en Compras.
        OR: [{ categoryId: null }, { category: { isExpense: false } }],
      },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        baseUnit: true,
        presentationUnitLabel: true,
        presentationUnitQty: true,
        presentations: true,
        category: { select: { name: true } },
      },
    }),
    listSuppliersForCapture(user.organizationId),
    almacenesAlCapturar(user.organizationId, user.sucursalId, undefined, visibles),
  ]);

  // El ultimo costo registrado de cada producto EN ESTA SUCURSAL: es lo que se pidio que viniera
  // prellenado en el precio. Sale de la misma funcion con la que se valua el inventario, no de un
  // recorrido del historial completo de compras como hace la pantalla de Compras: asi el precio
  // que se propone aqui y el valor que la pantalla de Existencias le pone a esa mercancia son el
  // mismo numero, y la lectura es acotada en vez de traerse anios de renglones.
  const costos = await getSucursalProductCosts(
    user.sucursalId,
    products.map((p) => p.id),
  );
  const ultimoCosto: Record<string, string> = {};
  for (const [productId, costo] of costos) ultimoCosto[productId] = costo.toString();

  return (
    <div className="max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-neutral-900">
          Registrar bonificacion
        </h1>
        <p className="mt-1 max-w-2xl text-sm text-neutral-500">
          Mercancia que el proveedor regalo. Entra al inventario igual que una compra.{" "}
          <strong className="font-medium">No genera cuenta por pagar</strong> y no le cambia el
          costo al producto: el precio que capturas aqui solo sirve para saber cuanto valio el
          regalo.
        </p>
      </div>
      {products.length === 0 ? (
        <p className="text-sm text-neutral-500">
          Primero agrega al menos un producto en el catalogo.
        </p>
      ) : (
        <BonificacionForm
          almacenes={almacenes}
          folioSugerido={formatBonificacionFolio(organization.nextBonificacionFolio)}
          suppliers={suppliers}
          ultimoCosto={ultimoCosto}
          products={products.map((p) => ({
            id: p.id,
            name: p.name,
            baseUnit: p.baseUnit as UnitValue,
            categoryName: p.category?.name ?? null,
            presentationUnitLabel: p.presentationUnitLabel,
            presentationUnitQty: p.presentationUnitQty ? p.presentationUnitQty.toString() : null,
            presentations: p.presentations.map((pres) => ({
              id: pres.id,
              label: pres.label,
              quantity: pres.quantity.toString(),
              unit: pres.unit as UnitValue,
            })),
          }))}
        />
      )}
    </div>
  );
}
