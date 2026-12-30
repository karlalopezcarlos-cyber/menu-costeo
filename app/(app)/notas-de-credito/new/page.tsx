import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { almacenesAlCapturar } from "@/lib/almacenes/captura";
import { almacenesVisibles } from "@/lib/almacenes/permiso";
import { getSucursalProductCosts } from "@/lib/costing";
import { listSuppliersForCapture } from "@/lib/suppliers";
import { formatNotaDeCreditoFolio } from "@/lib/notas-de-credito/folio";
import { type UnitValue } from "@/lib/units";
import NotaDeCreditoForm from "./NotaDeCreditoForm";

export default async function NuevaNotaDeCreditoPage() {
  const user = await requireSucursalContext();
  const visibles = almacenesVisibles(user);

  const [organization, products, suppliers, cuentas, { almacenes }] = await Promise.all([
    prisma.organization.findUniqueOrThrow({
      where: { id: user.organizationId },
      select: { nextNotaDeCreditoFolio: true },
    }),
    prisma.product.findMany({
      where: {
        organizationId: user.organizationId,
        archivedAt: null,
        isProcessed: false,
        // Lo que es gasto no se devuelve al proveedor como mercancia: esos productos no entran
        // al kardex. Mismo recorte que en Compras y en Bonificaciones.
        OR: [{ categoryId: null }, { category: { isExpense: false } }],
      },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        baseUnit: true,
        ivaRate: true,
        iepsRate: true,
        presentationUnitLabel: true,
        presentationUnitQty: true,
        presentations: true,
        category: { select: { name: true } },
      },
    }),
    listSuppliersForCapture(user.organizationId),
    // Las cuentas de esta sucursal y las de la empresa, que es como se listan en Pagos.
    prisma.account.findMany({
      where: {
        organizationId: user.organizationId,
        isActive: true,
        OR: [{ sucursalId: user.sucursalId }, { sucursalId: null }],
      },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    almacenesAlCapturar(user.organizationId, user.sucursalId, undefined, visibles),
  ]);

  // El ultimo costo registrado de cada producto EN ESTA SUCURSAL, para prellenar el precio de lo
  // devuelto. Sale de la misma funcion con la que se valua el inventario, igual que en
  // Bonificaciones: asi el precio que se propone aqui y el valor que Existencias le pone a esa
  // mercancia son el mismo numero.
  const costos = await getSucursalProductCosts(
    user.sucursalId,
    products.map((p) => p.id),
  );
  const ultimoCosto: Record<string, string> = {};
  for (const [productId, costo] of costos) ultimoCosto[productId] = costo.toString();

  return (
    <div className="max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-neutral-900">
          Registrar nota de credito
        </h1>
        <p className="mt-1 max-w-3xl text-sm text-neutral-500">
          Lo que el proveedor te acredita. Es el espejo de una compra:{" "}
          <strong className="font-medium">baja lo que le debes</strong> y, si le devolviste
          mercancia, tambien la saca del inventario.
        </p>
      </div>
      {suppliers.length === 0 ? (
        <p className="text-sm text-neutral-500">
          Primero da de alta al proveedor: una nota de credito siempre es de alguien.
        </p>
      ) : (
        <NotaDeCreditoForm
          almacenes={almacenes}
          cuentas={cuentas}
          folioSugerido={formatNotaDeCreditoFolio(organization.nextNotaDeCreditoFolio)}
          suppliers={suppliers}
          ultimoCosto={ultimoCosto}
          products={products.map((p) => ({
            id: p.id,
            name: p.name,
            baseUnit: p.baseUnit as UnitValue,
            categoryName: p.category?.name ?? null,
            ivaRate: p.ivaRate.toString(),
            iepsRate: p.iepsRate.toString(),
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
