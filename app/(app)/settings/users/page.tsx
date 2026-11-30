import { prisma } from "@/lib/prisma";
import { requireOrgSession } from "@/lib/tenant";
import SettingsNav from "../SettingsNav";
import OrgNameForm from "./OrgNameForm";
import OrgLogoForm from "./OrgLogoForm";
import MiCuentaForm from "./MiCuentaForm";
import UsersManager, { type UserRow } from "./UsersManager";

export default async function UsersPage() {
  const user = await requireOrgSession();

  const [organization, users, sucursales] = await Promise.all([
    prisma.organization.findUnique({ where: { id: user.organizationId } }),
    prisma.user.findMany({
      where: { organizationId: user.organizationId },
      orderBy: [{ role: "asc" }, { email: "asc" }],
      include: { sucursales: { include: { sucursal: { select: { id: true, name: true } } } } },
    }),
    prisma.sucursal.findMany({
      where: { organizationId: user.organizationId, isActive: true },
      orderBy: [{ isCentral: "desc" }, { name: "asc" }],
      select: { id: true, name: true },
    }),
  ]);

  if (!organization) return null;

  const yo = users.find((u) => u.id === user.id);

  // Las cuentas creadas antes solo guardaron el nombre completo en un campo: se parte en dos
  // para prellenar, y quien edite lo acomoda si quedo chueco.
  const miNombre = (() => {
    if (yo?.firstName || yo?.lastName) {
      return { firstName: yo.firstName ?? "", lastName: yo.lastName ?? "" };
    }
    const partes = (yo?.name ?? "").trim().split(/\s+/).filter(Boolean);
    if (partes.length === 0) return { firstName: "", lastName: "" };
    if (partes.length === 1) return { firstName: partes[0], lastName: "" };
    return { firstName: partes[0], lastName: partes.slice(1).join(" ") };
  })();

  const rows: UserRow[] = users.map((u) => ({
    id: u.id,
    email: u.email,
    username: u.username,
    name: u.name,
    firstName: u.firstName,
    lastName: u.lastName,
    role: u.role === "OWNER" ? "OWNER" : "STAFF",
    isActive: u.isActive,
    allowedPanels: u.allowedPanels,
    permissions: u.permissions,
    sucursalIds: u.sucursales.map((s) => s.sucursal.id),
    sucursalNames: u.sucursales.map((s) => s.sucursal.name),
  }));

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-neutral-900">Configuracion</h1>
        <SettingsNav active="/settings/users" />
        <p className="mt-3 text-sm text-neutral-500">
          Cambia el nombre de tu negocio y administra quien puede entrar a tu cuenta y que paneles
          puede ver cada quien.
        </p>
      </div>

      {user.role !== "OWNER" ? (
        <p className="text-sm text-neutral-500">
          Solo el dueno de la cuenta puede administrar el nombre del negocio y los usuarios.
        </p>
      ) : (
        <>
          <MiCuentaForm
            email={yo?.email ?? ""}
            username={yo?.username ?? null}
            firstName={miNombre.firstName}
            lastName={miNombre.lastName}
          />
          <OrgNameForm name={organization.name} />
          <OrgLogoForm hasLogo={!!organization.logo} updatedAt={organization.updatedAt.getTime()} />
          <UsersManager users={rows} sucursales={sucursales} />
        </>
      )}
    </div>
  );
}
