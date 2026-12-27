import { prisma } from "@/lib/prisma";
import { requireOrgSession } from "@/lib/tenant";
import { administraAlmacenes } from "@/lib/permissions";
import SettingsNav from "../SettingsNav";
import AlmacenesManager, { type AlmacenRow, type SucursalRow } from "./AlmacenesManager";

export default async function AlmacenesPage() {
  const user = await requireOrgSession();

  if (!administraAlmacenes(user.role, user.permissions)) {
    return (
      <div className="max-w-3xl space-y-6">
        <h1 className="text-2xl font-semibold tracking-tight text-neutral-900">Configuracion</h1>
        <SettingsNav active="/settings/almacenes" role={user.role} permissions={user.permissions} />
        <p className="rounded-xl border border-neutral-200 bg-white px-4 py-6 text-sm text-neutral-500">
          No tienes el permiso para administrar almacenes. Pideselo al dueno del negocio: esta
          en Configuracion &gt; Usuarios, en los permisos adicionales.
        </p>
      </div>
    );
  }

  const [almacenes, sucursales] = await Promise.all([
    prisma.warehouse.findMany({
      where: { organizationId: user.organizationId },
      orderBy: [{ archivedAt: "asc" }, { name: "asc" }],
      include: { sucursales: { select: { sucursalId: true } } },
    }),
    prisma.sucursal.findMany({
      where: { organizationId: user.organizationId, isActive: true },
      orderBy: [{ isCentral: "desc" }, { name: "asc" }],
      select: { id: true, name: true, defaultWarehouseId: true },
    }),
  ]);

  const filas: AlmacenRow[] = almacenes.map((a) => ({
    id: a.id,
    name: a.name,
    archivado: a.archivedAt !== null,
    sucursalIds: a.sucursales.map((s) => s.sucursalId),
  }));
  const columnas: SucursalRow[] = sucursales;

  return (
    <div className="max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-neutral-900">Configuracion</h1>
        <SettingsNav active="/settings/almacenes" role={user.role} permissions={user.permissions} />
        <p className="mt-3 max-w-3xl text-sm text-neutral-500">
          Los almacenes separan la existencia dentro de una sucursal: la barra y la cocina
          guardan cosas distintas y se cuentan por separado. La lista es del negocio entero y
          cada sucursal usa los que tiene, para que un platillo se pueda mandar a{" "}
          <i>Barra</i> una sola vez y funcione en todas.
        </p>
        <p className="mt-2 max-w-3xl text-sm text-neutral-500">
          Un almacen nuevo empieza <b>vacio</b>: nada se reparte solo. Para cargarlo se levanta
          un conteo fisico de ese almacen, y de ahi en adelante su existencia se calcula sola.
        </p>
      </div>

      <AlmacenesManager almacenes={filas} sucursales={columnas} />
    </div>
  );
}
