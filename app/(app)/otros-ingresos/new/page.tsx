import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { puedeVerCuentas } from "@/lib/cuentas/acceso";
import { cargarCuentasConSaldo } from "@/lib/cuentas/cuentas";
import OtroIngresoForm from "./OtroIngresoForm";

export default async function NuevoOtroIngresoPage() {
  const user = await requireSucursalContext();

  const grupos = await prisma.costGroup.findMany({
    where: { organizationId: user.organizationId },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    select: { id: true, name: true },
  });

  // Sin el panel de Cuentas se registra el ingreso pero no de donde cayo el dinero: ese permiso
  // es justo lo que separa anotar lo que entro de mover la caja.
  const cuentas = puedeVerCuentas(user)
    ? (await cargarCuentasConSaldo(user.organizationId, user.sucursalId)).map((c) => ({
        id: c.id,
        name: c.nombre,
      }))
    : [];

  return (
    <div className="max-w-3xl space-y-6">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold tracking-tight text-neutral-900">
          Registrar otro ingreso
        </h1>
        <Link href="/otros-ingresos" className="text-sm text-neutral-500 hover:underline">
          Volver
        </Link>
      </div>

      <OtroIngresoForm grupos={grupos} cuentas={cuentas} />
    </div>
  );
}
