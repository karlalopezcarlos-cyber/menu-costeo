import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { listSuppliersForCapture } from "@/lib/suppliers";
import { puedeVerCuentas } from "@/lib/cuentas/acceso";
import { cargarCuentasConSaldo } from "@/lib/cuentas/cuentas";
import ExpenseForm from "./ExpenseForm";

export default async function NewExpensePage() {
  const user = await requireSucursalContext();

  const [categories, suppliers, conceptos] = await Promise.all([
    prisma.expenseCategory.findMany({
      where: { organizationId: user.organizationId },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      // La tasa viaja al formulario para proponerla al elegir el tipo; la que se guarda es la
      // que quede en pantalla, no esta.
      select: { id: true, name: true, ivaRate: true },
    }),
    listSuppliersForCapture(user.organizationId),
    prisma.product.findMany({
      where: {
        organizationId: user.organizationId,
        archivedAt: null,
        category: { isExpense: true },
      },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        category: { select: { name: true } },
        // El tipo de gasto del concepto, cuando ya esta definido en el producto. Con el, la
        // captura deja de preguntarlo.
        expenseCategory: { select: { id: true, name: true, ivaRate: true } },
      },
    }),
  ]);

  /**
   * A quien se le pago la ultima vez cada concepto.
   *
   * Es una sugerencia, no una regla: el agua siempre se le paga a SIAPA y el cloro al mismo
   * abarrotero, asi que volver a elegirlo cada vez es trabajo que la pantalla puede ahorrar.
   * Se mira solo esta sucursal, porque el proveedor de un concepto cambia de plaza en plaza.
   */
  const ultimosGastos = await prisma.expense.findMany({
    where: { sucursalId: user.sucursalId, productId: { not: null }, supplierId: { not: null } },
    orderBy: [{ date: "desc" }, { createdAt: "desc" }],
    select: { productId: true, supplierId: true },
    take: 400,
  });
  const proveedorSugerido: Record<string, string> = {};
  for (const gasto of ultimosGastos) {
    // El primero que aparece es el mas reciente; los de atras ya no lo pisan.
    if (gasto.productId && gasto.supplierId && !proveedorSugerido[gasto.productId]) {
      proveedorSugerido[gasto.productId] = gasto.supplierId;
    }
  }

  // Quien no tiene el panel de Cuentas captura el gasto igual, pero sin poder sacar dinero de
  // una cuenta: ese permiso es justo lo que separa registrar de pagar.
  const cuentas = puedeVerCuentas(user)
    ? (await cargarCuentasConSaldo(user.organizationId, user.sucursalId)).map((c) => ({
        id: c.id,
        name: c.nombre,
      }))
    : [];

  return (
    <div className="max-w-4xl space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold tracking-tight text-neutral-900">Registrar gasto</h1>
        <Link href="/expenses" className="text-sm text-neutral-500 hover:underline">
          Volver
        </Link>
      </div>
      <ExpenseForm
        categories={categories.map((c) => ({
          id: c.id,
          name: c.name,
          ivaRate: c.ivaRate.toString(),
        }))}
        suppliers={suppliers}
        conceptos={conceptos.map((p) => ({
          id: p.id,
          name: p.name,
          categoryName: p.category?.name ?? null,
          tipo: p.expenseCategory
            ? {
                id: p.expenseCategory.id,
                name: p.expenseCategory.name,
                ivaRate: p.expenseCategory.ivaRate.toString(),
              }
            : null,
        }))}
        cuentas={cuentas}
        proveedorSugerido={proveedorSugerido}
      />
    </div>
  );
}
