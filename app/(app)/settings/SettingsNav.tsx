import Link from "next/link";
import { administraElNegocio, hasPermission } from "@/lib/permissions";
import type { UserPermission } from "@/generated/prisma/client";

/**
 * `soloDueno` marca lo que configura la organizacion entera, no una sucursal. Un encargado no lo
 * puede abrir —cada una de esas pantallas lo rechaza por su cuenta—, asi que tampoco se le
 * ensena la pestana: un menu que ofrece cosas que responden "solo el dueno" se lee como si algo
 * estuviera descompuesto.
 *
 * `soloCuentas` es lo mismo con otra llave: hay configuracion que decide cuanto dinero entra a
 * una cuenta, y esa pide el panel de Cuentas aunque viva aqui.
 *
 * `permiso` es la puerta de atras de `soloDueno`: una pestana del negocio que ademas se puede
 * delegar con un permiso suelto. Almacenes es la primera, para que quien lleva el inventario
 * pueda dar de alta la panaderia sin que haya que darle todo lo demas del dueno.
 */
const TABS: {
  href: string;
  label: string;
  soloDueno: boolean;
  soloCuentas?: boolean;
  permiso?: UserPermission;
}[] = [
  { href: "/settings/cost-groups", label: "Grupos de costo", soloDueno: false },
  { href: "/settings/categories", label: "Categorias de productos", soloDueno: false },
  { href: "/settings/expense-categories", label: "Tipos de gasto", soloDueno: false },
  { href: "/settings/recipe-categories", label: "Categorias de recetas", soloDueno: false },
  { href: "/settings/taxes", label: "Impuestos", soloDueno: false },
  { href: "/settings/comisiones", label: "Comisiones de terminal", soloDueno: false, soloCuentas: true },
  { href: "/settings/suppliers", label: "Proveedores", soloDueno: false },
  { href: "/settings/sucursales", label: "Sucursales", soloDueno: true },
  { href: "/settings/almacenes", label: "Almacenes", soloDueno: true, permiso: "MANAGE_WAREHOUSES" },
  { href: "/settings/fiscal", label: "Datos fiscales", soloDueno: true },
  { href: "/settings/orden-compra", label: "Orden de compra", soloDueno: true },
  { href: "/settings/store", label: "Tienda en linea", soloDueno: true },
  { href: "/settings/punto-de-venta", label: "Punto de venta", soloDueno: true },
  { href: "/settings/users", label: "Usuarios", soloDueno: false },
];

export default function SettingsNav({
  active,
  role,
  permissions,
  cuentas,
}: {
  active: string;
  role?: string;
  /** Los permisos finos de esta persona, para las pestanas delegables (ver `permiso`). */
  permissions?: UserPermission[];
  /** Si esta persona tiene el panel de Cuentas. Sin dato, se ensena todo. */
  cuentas?: boolean;
}) {
  // Sin rol se ensena todo, como antes: las pantallas que no se usaron aun no lo pasan y sus
  // propios guards siguen siendo los que mandan.
  const porDueno =
    role === undefined || administraElNegocio(role)
      ? TABS
      : TABS.filter(
          (t) => !t.soloDueno || (t.permiso !== undefined && hasPermission(role, permissions, t.permiso)),
        );
  const tabs = cuentas === false ? porDueno.filter((t) => !t.soloCuentas) : porDueno;

  return (
    <nav className="mt-3 flex gap-4 border-b border-neutral-200 text-sm">
      {tabs.map((tab) =>
        tab.href === active ? (
          <span key={tab.href} className="border-b-2 border-neutral-900 pb-2 font-medium text-neutral-900">
            {tab.label}
          </span>
        ) : (
          <Link key={tab.href} href={tab.href} className="pb-2 text-neutral-500 hover:text-neutral-900">
            {tab.label}
          </Link>
        ),
      )}
    </nav>
  );
}
