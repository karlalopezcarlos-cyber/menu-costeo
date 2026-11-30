/**
 * Quien puede que, por rol.
 *
 * Esto se prueba porque es el unico lugar del sistema donde un error no se ve: si el encargado
 * de una sucursal empieza a ver las demas, nada truena ni se pone rojo. Solo pasa.
 *
 * La prueba que de verdad importa es la ultima: ningun rol nuevo puede entrar por descuido a
 * veTodasLasSucursales. Si alguien agrega un rol y lo mete ahi sin pensarlo, esto falla.
 */
import {
  veTodasLasSucursales,
  tieneTodosLosPaneles,
  tieneTodosLosPermisos,
  administraElNegocio,
  administraUsuarios,
  hasPanelAccess,
  hasPermission,
  panelDeInicio,
} from "@/lib/permissions";

let mal = 0;

function esperado(etiqueta: string, obtenido: unknown, quiero: unknown) {
  const bien = obtenido === quiero;
  console.error(bien ? "  ok " : "  MAL", etiqueta, "->", obtenido, bien ? "" : `(queria ${quiero})`);
  if (!bien) mal++;
}

const ROLES = ["SUPERADMIN", "OWNER", "MANAGER", "STAFF"] as const;

/** Lo que debe contestar cada pregunta para cada rol. La tabla ES la especificacion. */
const TABLA: Record<
  (typeof ROLES)[number],
  { sucursales: boolean; paneles: boolean; permisos: boolean; negocio: boolean; usuarios: boolean }
> = {
  SUPERADMIN: { sucursales: true, paneles: true, permisos: true, negocio: true, usuarios: true },
  OWNER: { sucursales: true, paneles: true, permisos: true, negocio: true, usuarios: true },
  // El encargado: todos los paneles, PERO NO todas las sucursales, y no configura el negocio.
  MANAGER: { sucursales: false, paneles: true, permisos: true, negocio: false, usuarios: true },
  STAFF: { sucursales: false, paneles: false, permisos: false, negocio: false, usuarios: false },
};

for (const rol of ROLES) {
  console.error(`\n=== ${rol} ===`);
  const q = TABLA[rol];
  esperado("ve todas las sucursales", veTodasLasSucursales(rol), q.sucursales);
  esperado("tiene todos los paneles ", tieneTodosLosPaneles(rol), q.paneles);
  esperado("tiene todos los permisos", tieneTodosLosPermisos(rol), q.permisos);
  esperado("configura el negocio    ", administraElNegocio(rol), q.negocio);
  esperado("administra usuarios     ", administraUsuarios(rol), q.usuarios);
}

console.error("\n=== El encargado entra a un panel que nadie le marco ===");
esperado("MANAGER + COMPRAS sin marcar", hasPanelAccess("MANAGER", [], "PURCHASES"), true);
esperado("STAFF   + COMPRAS sin marcar", hasPanelAccess("STAFF", [], "PURCHASES"), false);
esperado("STAFF   + COMPRAS marcado   ", hasPanelAccess("STAFF", ["PURCHASES"], "PURCHASES"), true);

console.error("\n=== El Panel de inicio se otorga como cualquier otro ===");
// Esta es la parte que antes estaba forzada a true para todos. Ahi vive el Estado de Resultados.
esperado("STAFF   sin Panel marcado   ", hasPanelAccess("STAFF", [], "DASHBOARD"), false);
esperado("STAFF   con Panel marcado   ", hasPanelAccess("STAFF", ["DASHBOARD"], "DASHBOARD"), true);
esperado("STAFF   con otros, sin Panel", hasPanelAccess("STAFF", ["WASTE"], "DASHBOARD"), false);
esperado("MANAGER siempre ve el Panel ", hasPanelAccess("MANAGER", [], "DASHBOARD"), true);
esperado("OWNER   siempre ve el Panel ", hasPanelAccess("OWNER", [], "DASHBOARD"), true);

console.error("\n=== Donde aterriza cada quien (que nadie quede en un ciclo) ===");
// Si esto devolviera /dashboard para quien no tiene Panel, el middleware lo mandaria al Panel,
// el Panel lo rebotaria, y esa persona no podria usar la app. Es el ciclo que hay que evitar.
esperado("OWNER                 ", panelDeInicio("OWNER", []), "/dashboard");
esperado("MANAGER               ", panelDeInicio("MANAGER", []), "/dashboard");
esperado("STAFF con Panel       ", panelDeInicio("STAFF", ["DASHBOARD"]), "/dashboard");
esperado("STAFF sin Panel       ", panelDeInicio("STAFF", ["WASTE"]), "/waste");
esperado("STAFF solo compras    ", panelDeInicio("STAFF", ["PURCHASES"]), "/purchases");
// Con varios, cae en el primero del menu, no en el primero que le marcaron.
esperado("STAFF compras+mermas  ", panelDeInicio("STAFF", ["PURCHASES", "WASTE"]), "/waste");
esperado("STAFF sin nada        ", panelDeInicio("STAFF", []), null);

console.error("\n=== Permisos finos ===");
esperado("MANAGER exporta sin otorgar", hasPermission("MANAGER", [], "EXPORT_INCOME_STATEMENT"), true);
esperado("STAFF   exporta sin otorgar", hasPermission("STAFF", [], "EXPORT_INCOME_STATEMENT"), false);
esperado(
  "STAFF   exporta otorgado   ",
  hasPermission("STAFF", ["EXPORT_INCOME_STATEMENT"], "EXPORT_INCOME_STATEMENT"),
  true,
);

console.error("\n=== Un rol que nadie conoce no hereda NADA ===");
// Este es el punto del archivo. Antes el codigo preguntaba 'role !== "STAFF"', asi que cualquier
// cadena que no fuera exactamente "STAFF" --un rol nuevo, una cadena vacia, un typo-- se llevaba
// acceso a todas las sucursales. Ahora cada permiso es una lista de quienes SI.
for (const impostor of ["ENCARGADO", "manager", "Owner", "", "ADMIN", "GERENTE"]) {
  esperado(`"${impostor}" ve todas las sucursales`, veTodasLasSucursales(impostor), false);
  esperado(`"${impostor}" configura el negocio   `, administraElNegocio(impostor), false);
  esperado(`"${impostor}" administra usuarios    `, administraUsuarios(impostor), false);
}

console.error(mal === 0 ? "\nTodo bien." : `\n${mal} mal.`);
process.exit(mal === 0 ? 0 : 1);
