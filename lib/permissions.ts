import type { Panel, UserPermission } from "@/generated/prisma/client";

export const PANEL_DEFS: { key: Panel; section: string; href: string; label: string }[] = [
  { key: "DASHBOARD", section: "dashboard", href: "/dashboard", label: "Panel" },
  { key: "PRODUCTS", section: "products", href: "/products", label: "Productos" },
  { key: "WASTE", section: "waste", href: "/waste", label: "Mermas" },
  { key: "RECIPES", section: "recipes", href: "/recipes", label: "Recetas" },
  { key: "COSTEADOR", section: "costeador", href: "/costeador", label: "Costeador" },
  { key: "PRODUCTION", section: "production", href: "/production", label: "Produccion" },
  { key: "PORTIONING", section: "portioning", href: "/portioning", label: "Transformaciones" },
  { key: "INVENTORY", section: "inventory", href: "/inventory", label: "Inventario" },
  { key: "AUDIT", section: "audit", href: "/audit", label: "Auditoria" },
  { key: "KARDEX", section: "kardex", href: "/kardex", label: "Kardex" },
  { key: "ORDERS", section: "orders", href: "/orders", label: "Pedidos" },
  { key: "PLANNING", section: "planning", href: "/planning", label: "Proyeccion" },
  { key: "STORE_ORDERS", section: "store-orders", href: "/store-orders", label: "Pedidos en linea" },
  { key: "PURCHASES", section: "purchases", href: "/purchases", label: "Compras" },
  { key: "EXPENSES", section: "expenses", href: "/expenses", label: "Gastos" },
  { key: "REQUISITIONS", section: "requisitions", href: "/requisitions", label: "Requisiciones" },
  { key: "PAYMENTS", section: "payments", href: "/payments", label: "Pagos" },
  { key: "ACCOUNTS", section: "accounts", href: "/accounts", label: "Cuentas" },
  { key: "INTERNAL_SALES", section: "internal-sales", href: "/internal-sales", label: "Ventas internas" },
  { key: "SALES", section: "sales", href: "/sales", label: "Ventas" },
  { key: "MENU_ENGINEERING", section: "menu-engineering", href: "/menu-engineering", label: "Ingenieria de menu" },
  { key: "SETTINGS", section: "settings", href: "/settings/categories", label: "Configuracion" },
];

const SECTION_TO_PANEL = new Map(PANEL_DEFS.map((p) => [p.section, p.key]));

/** El panel al que pertenece una ruta, a partir de su primer segmento (ej. "/purchases/new" -> PURCHASES). */
export function panelForPath(pathname: string): Panel | null {
  const section = pathname.split("/")[1] ?? "";
  return SECTION_TO_PANEL.get(section) ?? null;
}

/** El Panel de Inicio/Dashboard siempre es visible; el resto depende de allowedPanels para STAFF. */
export function hasPanelAccess(role: string, allowedPanels: Panel[], panel: Panel): boolean {
  if (role !== "STAFF") return true;
  if (panel === "DASHBOARD") return true;
  return allowedPanels.includes(panel);
}

/** Lo que se puede otorgar a un STAFF, con el texto que lee quien administra usuarios. */
export const PERMISSION_DEFS: { key: UserPermission; label: string; hint: string }[] = [
  {
    key: "EXPORT_INCOME_STATEMENT",
    label: "Descargar el Estado de Resultados",
    hint: "Bajarlo como Excel o PDF. Verlo en pantalla depende del panel de Inicio; esto es poder sacar el archivo del sistema.",
  },
];

/**
 * Los OWNER y SUPERADMIN los tienen todos, igual que con los paneles. Para un STAFF, un permiso
 * que no esta en su lista no lo tiene: la lista vacia no significa "todavia no se configura",
 * significa que no.
 */
export function hasPermission(
  role: string,
  permissions: UserPermission[] | undefined,
  permission: UserPermission,
): boolean {
  if (role !== "STAFF") return true;
  return (permissions ?? []).includes(permission);
}
