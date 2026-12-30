import type { Panel, UserPermission } from "@/generated/prisma/client";

export const PANEL_DEFS: { key: Panel; section: string; href: string; label: string }[] = [
  { key: "DASHBOARD", section: "dashboard", href: "/dashboard", label: "Panel" },
  { key: "PRODUCTS", section: "products", href: "/products", label: "Productos" },
  { key: "WASTE", section: "waste", href: "/waste", label: "Consumos y mermas" },
  { key: "RECIPES", section: "recipes", href: "/recipes", label: "Recetas" },
  { key: "COSTEADOR", section: "costeador", href: "/costeador", label: "Costeador" },
  { key: "PRODUCTION", section: "production", href: "/production", label: "Produccion" },
  { key: "PORTIONING", section: "portioning", href: "/portioning", label: "Transformaciones" },
  { key: "INVENTORY", section: "inventory", href: "/inventory", label: "Inventario" },
  { key: "STOCK", section: "existencias", href: "/existencias", label: "Existencias" },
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
  { key: "OTHER_INCOME", section: "otros-ingresos", href: "/otros-ingresos", label: "Otros ingresos" },
  { key: "CASH_FLOW", section: "flujo", href: "/flujo", label: "Flujo de efectivo" },
  { key: "MENU_ENGINEERING", section: "menu-engineering", href: "/menu-engineering", label: "Ingenieria de menu" },
  { key: "SETTINGS", section: "settings", href: "/settings/categories", label: "Configuracion" },
];

/**
 * Pantallas que no son un panel propio pero cuelgan del permiso de otro.
 *
 * El centro de alertas no tiene su propio panel a proposito: todo lo que enseña --cobertura,
 * sobrestock y que falta contar-- sale de Inventario, asi que quien no puede ver Inventario
 * tampoco debe verlo resumido aqui. Un panel nuevo seria ademas un valor nuevo en el enum, o
 * sea una migracion, para no decidir nada distinto.
 *
 * Bonificaciones cuelga de Compras por decision del cliente: quien captura compras captura
 * bonificaciones. Se puede separar despues --seria un valor nuevo en el enum Panel y una
 * migracion-- sin tocar ninguna pantalla, porque el unico lugar que decide quien entra es esta
 * lista.
 */
const SECCIONES_PRESTADAS: [string, Panel][] = [
  ["alertas", "INVENTORY"],
  ["bonificaciones", "PURCHASES"],
  ["notas-de-credito", "PURCHASES"],
];

const SECTION_TO_PANEL = new Map<string, Panel>([
  ...PANEL_DEFS.map((p) => [p.section, p.key] as [string, Panel]),
  ...SECCIONES_PRESTADAS,
]);

/** El panel al que pertenece una ruta, a partir de su primer segmento (ej. "/purchases/new" -> PURCHASES). */
export function panelForPath(pathname: string): Panel | null {
  const section = pathname.split("/")[1] ?? "";
  return SECTION_TO_PANEL.get(section) ?? null;
}

/**
 * Quien ve TODAS las sucursales de la organizacion.
 *
 * De esta pregunta cuelga que los datos de una sucursal no se asomen en otra, asi que esta
 * escrita como la lista de quienes SI, nunca como "todos menos STAFF". La diferencia no es de
 * estilo: con "menos STAFF", el dia que se agrega un rol nuevo hereda en silencio el acceso a
 * todas las sucursales, que es justo el error que no se puede cometer aqui. Un rol nuevo entra
 * a esta lista a mano o no entra.
 *
 * El encargado de sucursal (MANAGER) NO esta: ve todos los paneles, pero solo con los datos de
 * las sucursales que trae asignadas.
 */
export function veTodasLasSucursales(role: string): boolean {
  return role === "OWNER" || role === "SUPERADMIN";
}

/** Quien entra a todos los paneles sin que se los marquen uno por uno. */
export function tieneTodosLosPaneles(role: string): boolean {
  return role === "OWNER" || role === "SUPERADMIN" || role === "MANAGER";
}

/** Quien tiene todos los permisos finos sin que se los otorguen uno por uno. */
export function tieneTodosLosPermisos(role: string): boolean {
  return role === "OWNER" || role === "SUPERADMIN" || role === "MANAGER";
}

/**
 * Quien configura el negocio entero: datos fiscales, sucursales, tienda en linea, datos de la
 * orden de compra, nombre y logo. Son cosas de la organizacion, no de una sucursal, asi que el
 * encargado no las toca.
 */
export function administraElNegocio(role: string): boolean {
  return role === "OWNER" || role === "SUPERADMIN";
}

/**
 * Quien administra el catalogo de almacenes.
 *
 * Separado de `administraElNegocio` para poder delegarlo. Lo demas de Configuracion --datos
 * fiscales, sucursales, tienda en linea-- sigue siendo solo del dueno; esto se puede soltar,
 * porque quien lleva el inventario es quien sabe que la barra y la cocina son dos cosas.
 *
 * El dueno y el superadmin lo tienen siempre (lo resuelve `hasPermission`). El encargado NO lo
 * hereda: el permiso esta marcado `soloExplicito` porque apagar un almacen mueve donde vive la
 * existencia de TODAS las sucursales, no solo de la suya.
 */
export function administraAlmacenes(
  role: string,
  permissions: UserPermission[] | undefined,
): boolean {
  return hasPermission(role, permissions, "MANAGE_WAREHOUSES");
}

/**
 * Quien da de alta usuarios. El encargado si puede, pero solo gente de SU sucursal y solo como
 * STAFF: las dos restricciones se aplican en app/(app)/settings/users/actions.ts, no aqui.
 */
export function administraUsuarios(role: string): boolean {
  return role === "OWNER" || role === "SUPERADMIN" || role === "MANAGER";
}

/**
 * Si esta persona puede ver ese panel.
 *
 * El Panel de inicio (DASHBOARD) se otorga como cualquier otro. Antes estaba forzado a visible
 * para todos, y no debia: ahi vive el Estado de Resultados, o sea las ventas y la utilidad del
 * negocio. Quien captura mermas no tiene por que verlas.
 */
export function hasPanelAccess(role: string, allowedPanels: Panel[], panel: Panel): boolean {
  if (tieneTodosLosPaneles(role)) return true;
  return allowedPanels.includes(panel);
}

/**
 * A donde mandar a alguien al entrar, o cuando toca una pantalla que no le corresponde.
 *
 * Antes era siempre /dashboard, porque el Panel no se le podia quitar a nadie. Ahora que si, un
 * destino fijo seria un ciclo cerrado: a quien no tiene Panel se le mandaria al Panel, que lo
 * volveria a rebotar al Panel. Se devuelve el primero que SI tiene, en el orden del menu, para
 * que aterrice en lo que usa todos los dias.
 *
 * Devuelve null cuando no tiene ninguno. Eso no es un error del sistema sino un usuario al que
 * no se le ha marcado nada todavia, y se le dice con todas sus letras en vez de rebotarlo.
 */
export function panelDeInicio(role: string, allowedPanels: Panel[]): string | null {
  const primero = PANEL_DEFS.find((p) => hasPanelAccess(role, allowedPanels, p.key));
  return primero?.href ?? null;
}

/** Lo que se puede otorgar, con el texto que lee quien administra usuarios. */
export const PERMISSION_DEFS: {
  key: UserPermission;
  label: string;
  hint: string;
  /**
   * El permiso NO se hereda por ser encargado: hay que marcarselo a mano, igual que a un STAFF.
   *
   * Sin esta marca, un permiso nuevo se lo queda todo encargado el dia que se agrega, sin que
   * nadie lo decida. Para la mayoria eso esta bien -un encargado hace el trabajo del dia- pero
   * no para lo que congela las cifras del negocio.
   */
  soloExplicito?: boolean;
}[] = [
  {
    key: "EXPORT_INCOME_STATEMENT",
    label: "Descargar el Estado de Resultados",
    hint: "Bajarlo como Excel o PDF. Verlo en pantalla depende del panel de Inicio; esto es poder sacar el archivo del sistema.",
  },
  {
    key: "CLOSE_PERIOD",
    label: "Cerrar y reabrir periodos",
    hint: "Congelar las cifras de su sucursal hasta una fecha: ya no se puede capturar ni corregir nada con fecha dentro de lo cerrado. Tambien poder reabrirlo, dejando escrito por que.",
    soloExplicito: true,
  },
  {
    key: "PUBLISH_ANNOUNCEMENTS",
    label: "Publicar avisos en el tablero",
    hint: "Escribir avisos que le aparecen a toda la gente de su sucursal, con su visto y su enterado. Leer el tablero no necesita permiso: esto es poder escribir en el.",
    soloExplicito: true,
  },
  {
    key: "MANAGE_WAREHOUSES",
    label: "Administrar almacenes",
    hint: "Crear almacenes, renombrarlos, prenderlos y apagarlos, y decir cuales usa cada sucursal. Es el catalogo del negocio entero: un almacen nuevo aparece en todas las sucursales a las que se lo marques.",
    soloExplicito: true,
  },
];

/** Los permisos que ni siquiera un encargado hereda: se marcan uno por uno. */
const SOLO_EXPLICITOS = new Set<UserPermission>(
  PERMISSION_DEFS.filter((p) => p.soloExplicito).map((p) => p.key),
);

/**
 * Los OWNER y SUPERADMIN los tienen todos, igual que con los paneles. Para un STAFF, un permiso
 * que no esta en su lista no lo tiene: la lista vacia no significa "todavia no se configura",
 * significa que no.
 *
 * El encargado hereda los permisos normales pero NO los marcados `soloExplicito`: esos se le
 * otorgan igual que a cualquiera, desde Configuracion > Usuarios. El dueño si los tiene siempre;
 * es su negocio y no tendria a quien pedirselos.
 */
export function hasPermission(
  role: string,
  permissions: UserPermission[] | undefined,
  permission: UserPermission,
): boolean {
  if (role === "OWNER" || role === "SUPERADMIN") return true;
  if (tieneTodosLosPermisos(role) && !SOLO_EXPLICITOS.has(permission)) return true;
  return (permissions ?? []).includes(permission);
}

/**
 * Cual de los negocios de una persona esta mirando ahorita.
 *
 * La eleccion llega en una cookie, y una cookie la escribe quien navega. Por eso aqui no se
 * pregunta "que trae la cookie" sino "lo que trae la cookie esta en SU lista": teclear el id de
 * un negocio ajeno tiene que no servir de nada. Sin este filtro, cambiar de restaurante seria
 * cuestion de editar una cadena en el navegador.
 *
 * Vive aqui y no junto a requireOrgSession para poder probarse sin levantar media aplicacion, que
 * es la misma razon por la que el resto de las preguntas de acceso tambien viven en este archivo.
 *
 * Quien no tenga ningun negocio recibe null; a esa persona hay que explicarle, no mandarla a otra
 * pantalla que la rebote.
 */
export function negocioActivo(negocios: string[], elegido: string | undefined | null): string | null {
  if (negocios.length === 0) return null;
  if (elegido && negocios.includes(elegido)) return elegido;
  return negocios[0];
}

/**
 * Cual sucursal queda activa de entre las que esta persona SI puede ver en el negocio activo.
 *
 * Misma regla que negocioActivo y por la misma razon: la eleccion llega en una cookie que quien
 * navega puede escribir a mano, asi que se valida contra una lista, nunca se toma tal cual.
 *
 * La lista que recibe ya viene filtrada por negocio, y ahi esta el punto: mientras una persona
 * pertenecia a un solo negocio, sus sucursales no podian ser de otro y bastaba con mirar sus
 * asignaciones. Desde que puede pertenecer a varios, esa suposicion dejo de ser cierta.
 */
export function sucursalActiva(permitidas: string[], elegida: string | undefined | null): string | null {
  if (permitidas.length === 0) return null;
  if (elegida && permitidas.includes(elegida)) return elegida;
  return permitidas[0];
}
