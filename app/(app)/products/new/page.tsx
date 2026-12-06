import { prisma } from "@/lib/prisma";
import { requireOrgSession } from "@/lib/tenant";
import { listSuppliersForCapture } from "@/lib/suppliers";
import NewProductForm from "./NewProductForm";

export default async function NewProductPage() {
  const user = await requireOrgSession();
  const [categories, suppliers, tiposDeGasto] = await Promise.all([
    prisma.productCategory.findMany({
      where: { organizationId: user.organizationId },
      orderBy: { name: "asc" },
    }),
    listSuppliersForCapture(user.organizationId),
    prisma.expenseCategory.findMany({
      where: { organizationId: user.organizationId },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: { id: true, name: true },
    }),
  ]);

  return (
    <div className="max-w-md space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight text-neutral-900">Nuevo producto</h1>
      <NewProductForm categories={categories} suppliers={suppliers} tiposDeGasto={tiposDeGasto} />
    </div>
  );
}
