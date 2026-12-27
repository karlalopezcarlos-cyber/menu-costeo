/**
 * Quien puede ver que almacenes.
 *
 * Una sola regla, y esta escrita al derecho a proposito:
 *
 *   quien no tiene ningun almacen marcado ve TODOS los de su sucursal.
 *
 * Al reves --marcar para poder ver-- el dia que esto se prende se quedan ciegas las 15
 * sucursales hasta que alguien vaya marcando persona por persona. Asi, prenderlo no le cambia
 * nada a nadie y restringir es un acto deliberado sobre una persona concreta.
 *
 * La segunda regla es que la restriccion se evalua POR SUCURSAL y por interseccion: de los
 * almacenes que esa sucursal tiene prendidos, se queda con los que la persona trae marcados.
 * Si no trae marcado ninguno de esa sucursal, ahi no esta restringida. Marcarle Barra en
 * Jardines no puede dejarla ciega en Villasur, que es otra sucursal con otros almacenes --y
 * desde que una persona puede trabajar en varios negocios, hasta de otro negocio.
 */
import { veTodasLasSucursales } from "@/lib/permissions";

/** Los almacenes que puede ver, o null cuando no esta restringida. */
export type AlmacenesVisibles = Set<string> | null;

/**
 * Lo que esta persona trae marcado, listo para filtrar.
 *
 * El dueno y el superadmin no se filtran nunca: ven todas las sucursales del negocio, asi que
 * tambien todos sus almacenes, y el formulario de usuarios ni les ofrece la lista. Es la misma
 * linea que `veTodasLasSucursales`, y a proposito: dos preguntas de alcance que se contesten
 * distinto terminan en una pantalla que ensena la sucursal entera menos un almacen.
 */
export function almacenesVisibles(user: {
  role: string;
  warehouseIds?: string[] | null;
}): AlmacenesVisibles {
  if (veTodasLasSucursales(user.role)) return null;
  const marcados = user.warehouseIds ?? [];
  if (marcados.length === 0) return null;
  return new Set(marcados);
}

/**
 * De los almacenes de una sucursal, los que esta persona puede ver.
 *
 * Devolver la lista completa cuando la interseccion queda vacia no es un descuido: es la
 * segunda regla de arriba. Sus marcas son de otra sucursal, asi que aqui no dicen nada, y
 * dejarla sin ningun almacen la dejaria sin poder capturar.
 */
export function recortarALoSuyo<T extends { id: string }>(
  almacenes: T[],
  visibles: AlmacenesVisibles,
): T[] {
  if (!visibles) return almacenes;
  const suyos = almacenes.filter((a) => visibles.has(a.id));
  return suyos.length > 0 ? suyos : almacenes;
}
