import { prisma } from "@/lib/prisma";
import { requireOrgSession } from "@/lib/tenant";
import { administraUsuarios, veTodasLasSucursales } from "@/lib/permissions";
import { almacenesVisibles, recortarALoSuyo } from "@/lib/almacenes/permiso";
import SettingsNav from "../SettingsNav";
import OrgNameForm from "./OrgNameForm";
import OrgLogoForm from "./OrgLogoForm";
import MiCuentaForm from "./MiCuentaForm";
import UsersManager, { type UserRow } from "./UsersManager";

export default async function UsersPage() {
  const user = await requireOrgSession();

  const esDueno = veTodasLasSucursales(user.role);
  const puedeAdministrar = administraUsuarios(user.role);

  // Las sucursales que esta persona puede repartir. Se leen de la base y no de la sesion por la
  // misma razon que en las acciones: el token se firmo cuando entro y puede traer sucursales que
  // ya le quitaron. Para operar su dia eso da igual; para repartir accesos, no.
  const mias = esDueno
    ? []
    : (
        await prisma.userSucursal.findMany({
          where: { userId: user.id },
          select: { sucursalId: true },
        })
      ).map((s) => s.sucursalId);

  // Los almacenes que esta persona puede repartir, con el mismo criterio que la accion: los
  // del negocio recortados a los suyos. Y si el recorte le quito algo, porque entonces dejar
  // las casillas en blanco deja de valer (ver resolveWarehouseIds en actions.ts).
  const misAlmacenes = esDueno
    ? []
    : (
        await prisma.userWarehouse.findMany({
          where: { userId: user.id },
          select: { warehouseId: true },
        })
      ).map((a) => a.warehouseId);

  const [organization, users, sucursales, almacenesDelNegocio] = await Promise.all([
    // logoMimeType y no logo: solo hace falta saber si hay uno. Los dos se escriben y se borran
    // juntos (ver updateOrgLogo/removeOrgLogo), asi que uno responde por el otro sin traer los
    // bytes de la imagen nada mas para pintar un boton.
    prisma.organization.findUnique({
      where: { id: user.organizationId },
      select: { name: true, logoMimeType: true, updatedAt: true },
    }),
    prisma.user.findMany({
      where: {
        organizationId: user.organizationId,
        // Un encargado ve a su propio renglon y al personal de SUS sucursales. Alguien que ademas
        // trabaja en otra sucursal no aparece: no es suyo, y ensenarselo seria asomarse a una
        // sucursal ajena aunque no lo pudiera editar.
        ...(esDueno
          ? {}
          : {
              OR: [
                { id: user.id },
                {
                  role: "STAFF",
                  sucursales: { some: {} },
                  NOT: { sucursales: { some: { sucursalId: { notIn: mias } } } },
                },
              ],
            }),
      },
      orderBy: [{ role: "asc" }, { email: "asc" }],
      include: {
        sucursales: { include: { sucursal: { select: { id: true, name: true } } } },
        almacenes: { select: { warehouseId: true } },
      },
    }),
    prisma.sucursal.findMany({
      where: {
        organizationId: user.organizationId,
        isActive: true,
        ...(esDueno ? {} : { id: { in: mias } }),
      },
      orderBy: [{ isCentral: "desc" }, { name: "asc" }],
      select: { id: true, name: true },
    }),
    prisma.warehouse.findMany({
      where: { organizationId: user.organizationId, archivedAt: null },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
  ]);

  const almacenes = recortarALoSuyo(
    almacenesDelNegocio,
    almacenesVisibles({ role: user.role, warehouseIds: misAlmacenes }),
  );
  const yoEstoyRestringida = almacenes.length !== almacenesDelNegocio.length;
  const nombreDeAlmacen = new Map(almacenesDelNegocio.map((a) => [a.id, a.name]));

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
    role: u.role === "OWNER" ? "OWNER" : u.role === "MANAGER" ? "MANAGER" : "STAFF",
    isActive: u.isActive,
    allowedPanels: u.allowedPanels,
    permissions: u.permissions,
    sucursalIds: u.sucursales.map((s) => s.sucursal.id),
    sucursalNames: u.sucursales.map((s) => s.sucursal.name),
    warehouseIds: u.almacenes.map((a) => a.warehouseId),
    // Una marca puede apuntar a un almacen archivado, que ya no esta en la lista: se omite del
    // texto en vez de ensenar un id. La marca se queda en la base; si lo vuelven a prender,
    // vuelve a contar.
    warehouseNames: u.almacenes
      .map((a) => nombreDeAlmacen.get(a.warehouseId))
      .filter((n): n is string => !!n),
  }));

  return (
    <div className="max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-neutral-900">Configuracion</h1>
        <SettingsNav active="/settings/users" role={user.role} permissions={user.permissions} />
        <p className="mt-3 text-sm text-neutral-500">
          {esDueno
            ? "Cambia el nombre de tu negocio y administra quien puede entrar a tu cuenta y que paneles puede ver cada quien."
            : "Administra al personal de tu sucursal y cambia tus propios datos de acceso."}
        </p>
      </div>

      {!puedeAdministrar ? (
        <p className="text-sm text-neutral-500">
          Solo el dueno de la cuenta y los encargados de sucursal pueden administrar usuarios.
        </p>
      ) : (
        <>
          <MiCuentaForm
            email={yo?.email ?? ""}
            username={yo?.username ?? null}
            firstName={miNombre.firstName}
            lastName={miNombre.lastName}
          />
          {esDueno && (
            <>
              <OrgNameForm name={organization.name} />
              <OrgLogoForm
            hasLogo={!!organization.logoMimeType}
            updatedAt={organization.updatedAt.getTime()}
          />
            </>
          )}
          {sucursales.length === 0 ? (
            <p className="rounded-xl border border-neutral-200 bg-white p-4 text-sm text-neutral-500 shadow-sm">
              Tu usuario no tiene ninguna sucursal asignada, asi que no hay a quien dar de alta.
              Pidele al dueno de la cuenta que te asigne una.
            </p>
          ) : (
            <UsersManager
              users={rows}
              sucursales={sucursales}
              almacenes={almacenes}
              yoEstoyRestringida={yoEstoyRestringida}
              puedeNombrarEncargados={esDueno}
              miId={user.id}
            />
          )}
        </>
      )}
    </div>
  );
}
