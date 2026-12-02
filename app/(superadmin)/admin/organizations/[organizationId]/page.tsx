import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/tenant";
import OrgUsersManager, { type OrgUserRow } from "./OrgUsersManager";
import ConectarPersonaForm from "./ConectarPersonaForm";

export default async function OrganizationDetailPage({
  params,
}: {
  params: Promise<{ organizationId: string }>;
}) {
  await requireRole(["SUPERADMIN"]);
  const { organizationId } = await params;

  // Se lista por membresia (miembros) y no por el campo viejo organizationId: desde que una
  // persona entra a varios negocios, el campo apunta a uno solo y dejaria fuera justo a los
  // socios conectados desde aqui, que son los que hay que poder ver.
  const organization = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: {
      id: true,
      name: true,
      miembros: {
        orderBy: { createdAt: "asc" },
        select: {
          user: {
            select: {
              id: true,
              email: true,
              name: true,
              role: true,
              isActive: true,
              allowedPanels: true,
              sucursales: { select: { sucursal: { select: { id: true, name: true } } } },
              organizaciones: { select: { organization: { select: { name: true } } } },
            },
          },
        },
      },
      sucursales: {
        where: { isActive: true },
        orderBy: [{ isCentral: "desc" }, { name: "asc" }],
        select: { id: true, name: true },
      },
    },
  });
  if (!organization) notFound();

  const rows: OrgUserRow[] = organization.miembros
    .map((m) => m.user)
    .sort((a, b) => a.role.localeCompare(b.role) || a.email.localeCompare(b.email))
    .map((u) => ({
      id: u.id,
      email: u.email,
      name: u.name,
      role: u.role === "OWNER" ? "OWNER" : u.role === "MANAGER" ? "MANAGER" : "STAFF",
      isActive: u.isActive,
      allowedPanels: u.allowedPanels,
      sucursalIds: u.sucursales.map((s) => s.sucursal.id),
      sucursalNames: u.sucursales.map((s) => s.sucursal.name),
      negocioNames: u.organizaciones.map((o) => o.organization.name),
    }));
  const sucursales = organization.sucursales;

  return (
    <div className="max-w-4xl space-y-6">
      <div>
        <Link href="/admin/organizations" className="text-sm text-neutral-500 hover:underline">
          ← Restaurantes
        </Link>
        <h1 className="mt-1 text-2xl font-semibold text-neutral-900">{organization.name}</h1>
        <p className="mt-1 text-sm text-neutral-500">
          Correo y contrasena de los usuarios de este cliente. La contrasena no se puede ver una vez
          guardada, pero puedes asignar una nueva.
        </p>
      </div>

      <ConectarPersonaForm organizationId={organization.id} />

      <OrgUsersManager organizationId={organization.id} users={rows} sucursales={sucursales} />
    </div>
  );
}
