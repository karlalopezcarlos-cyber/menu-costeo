/**
 * Cual negocio y cual sucursal quedan activos, y sobre todo cuales NO.
 *
 * Esto se prueba por la misma razon que los permisos por rol: si falla, nada truena. La pantalla
 * se pinta igual de bonita, solo que con los numeros de otro restaurante. Es exactamente lo que
 * paso el 1 de diciembre por otra via, y es el unico error de este cambio que llegaria a los
 * clientes sin hacer ruido.
 *
 * El caso que importa es el tercero: una cookie que apunta a un negocio ajeno no debe servir de
 * nada. Si alguien borra ese filtro, esta prueba se pone roja.
 */
import { negocioActivo, sucursalActiva } from "@/lib/permissions";

let mal = 0;

function esperado(etiqueta: string, obtenido: unknown, quiero: unknown) {
  const bien = obtenido === quiero;
  console.error(bien ? "  ok " : "  MAL", etiqueta, "->", obtenido, bien ? "" : `(queria ${quiero})`);
  if (!bien) mal++;
}

const MOMA = "org_moma";
const TERRANOVA = "org_terranova";
const AJENO = "org_de_alguien_mas";

console.error("=== Una sola organizacion ===");
esperado("sin cookie            ", negocioActivo([MOMA], undefined), MOMA);
esperado("cookie vacia          ", negocioActivo([MOMA], ""), MOMA);
esperado("cookie nula           ", negocioActivo([MOMA], null), MOMA);
esperado("cookie con la suya    ", negocioActivo([MOMA], MOMA), MOMA);

console.error("\n=== Varias organizaciones: manda la cookie ===");
esperado("elige la segunda      ", negocioActivo([MOMA, TERRANOVA], TERRANOVA), TERRANOVA);
esperado("elige la primera      ", negocioActivo([MOMA, TERRANOVA], MOMA), MOMA);
esperado("sin cookie -> primera ", negocioActivo([MOMA, TERRANOVA], undefined), MOMA);

console.error("\n=== El punto del archivo: una cookie ajena NO sirve ===");
// Nadie teclea esto por accidente. Se escribe a mano en el navegador, y si se tomara tal cual,
// cambiar de restaurante seria cuestion de editar una cadena.
esperado("negocio ajeno         ", negocioActivo([MOMA], AJENO), MOMA);
esperado("ajeno con varias      ", negocioActivo([MOMA, TERRANOVA], AJENO), MOMA);
esperado("cadena basura         ", negocioActivo([MOMA], "'; drop table users;--"), MOMA);
esperado("id con espacio al final", negocioActivo([MOMA], `${MOMA} `), MOMA);
esperado("id en mayusculas      ", negocioActivo([MOMA], MOMA.toUpperCase()), MOMA);
esperado("prefijo del id bueno  ", negocioActivo([MOMA], MOMA.slice(0, 5)), MOMA);

console.error("\n=== Sin ningun negocio ===");
// Devuelve null a proposito en vez de inventarse uno: a esa persona hay que explicarle que no
// esta conectada, no meterla al primer negocio que haya.
esperado("lista vacia, sin cookie", negocioActivo([], undefined), null);
esperado("lista vacia, con cookie", negocioActivo([], MOMA), null);

console.error("\n=== Sucursal activa: misma regla, un piso abajo ===");
// La lista que recibe ya viene filtrada por negocio (eso lo hace la consulta de requireSucursalContext).
// Aqui se prueba que, dada esa lista, nunca se escoja algo que no este en ella.
const SUC_A = "suc_lafayette";
const SUC_B = "suc_prestamos";
const SUC_AJENA = "suc_de_otro_negocio";

esperado("sin cookie            ", sucursalActiva([SUC_A], undefined), SUC_A);
esperado("cookie con la suya    ", sucursalActiva([SUC_A, SUC_B], SUC_B), SUC_B);
esperado("sin cookie -> primera ", sucursalActiva([SUC_A, SUC_B], undefined), SUC_A);

// El caso que provoco este arreglo: el encargado cambia de negocio y la cookie todavia apunta a
// la sucursal del negocio anterior. Si eso se tomara, la pantalla diria un restaurante y mostraria
// los numeros de otro, que es exactamente lo que estaba pasando en produccion.
esperado("sucursal de otro negocio", sucursalActiva([SUC_A], SUC_AJENA), SUC_A);
esperado("sin ninguna en el negocio", sucursalActiva([], SUC_AJENA), null);
esperado("sin ninguna, sin cookie ", sucursalActiva([], undefined), null);
esperado("cadena basura         ", sucursalActiva([SUC_A], "'; drop table users;--"), SUC_A);

console.error(mal === 0 ? "\nTodo bien." : `\n${mal} mal.`);
process.exit(mal === 0 ? 0 : 1);
