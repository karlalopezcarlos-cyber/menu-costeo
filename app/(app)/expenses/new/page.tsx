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

  // Quien no tiene el panel de Cuentas captura el gasto igual, pero sin poder sacar dinero de
  // una cuenta: ese permiso es justo lo que separa registrar de pagar.
  const cuentas = puedeVerCuentas(user)
    ? (await cargarCuentasConSaldo(user.organizationId, user.sucursalId)).map((c) => ({
        id: c.id,
        name: c.nombre,
      }))
    : [];

  return (
    <div className="max-w-2xl space-y-6">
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
      />
    </div>
  );
}
