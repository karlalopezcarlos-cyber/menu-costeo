import Link from "next/link";
import { administraElNegocio } from "@/lib/permissions";

/**
 * `soloDueno` marca lo que configura la organizacion entera, no una sucursal. Un encargado no lo
 * puede abrir —cada una de esas pantallas lo rechaza por su cuenta—, asi que tampoco se le
 * ensena la pestana: un menu que ofrece cosas que responden "solo el dueno" se lee como si algo
 * estuviera descompuesto.
 */
const TABS = [
  { href: "/settings/cost-groups", label: "Grupos de costo", soloDueno: false },
  { href: "/settings/categories", label: "Categorias de productos", soloDueno: false },
  { href: "/settings/expense-categories", label: "Tipos de gasto", soloDueno: false },
  { href: "/settings/recipe-categories", label: "Categorias de recetas", soloDueno: false },
  { href: "/settings/taxes", label: "Impuestos", soloDueno: false },
  { href: "/settings/suppliers", label: "Proveedores", soloDueno: false },
  { href: "/settings/sucursales", label: "Sucursales", soloDueno: true },
  { href: "/settings/fiscal", label: "Datos fiscales", soloDueno: true },
  { href: "/settings/orden-compra", label: "Orden de compra", soloDueno: true },
  { href: "/settings/store", label: "Tienda en linea", soloDueno: true },
  { href: "/settings/users", label: "Usuarios", soloDueno: false },
];

export default function SettingsNav({ active, role }: { active: string; role?: string }) {
  // Sin rol se ensena todo, como antes: las pantallas que no se usaron aun no lo pasan y sus
  // propios guards siguen siendo los que mandan.
  const tabs = role === undefined || administraElNegocio(role) ? TABS : TABS.filter((t) => !t.soloDueno);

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
