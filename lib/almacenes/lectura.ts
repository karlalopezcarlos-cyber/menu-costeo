/**
 * Leer existencias de UN almacen.
 *
 * Aqui vive una sola regla, y es la que hace que prender almacenes no reescriba nada:
 *
 *   un movimiento sin almacen pertenece al almacen por omision de su sucursal.
 *
 * Una sucursal que ya venia operando crea su almacen (ej. OPERACION), lo deja por omision, y
 * sus meses de compras, mermas, conteos y requisiciones se leen como de ahi sin que nadie toque
 * un renglon. El almacen nuevo (ej. PANADERIA) nace vacio y arranca con sus propios
 * movimientos. Esa es toda la migracion de datos: ninguna.
 *
 * La contraparte es que el almacen por omision de una sucursal con historia no se puede cambiar
 * a la ligera: cambiarlo movería esa historia de almacen en silencio. Quien lo cambia tiene que
 * toparse con un candado, no con una sorpresa (ver `puedeCambiarElPorOmision`).
 */
import { prisma } from "@/lib/prisma";
import type { Cliente } from "@/lib/gente/sucursal";
import { recortarALoSuyo, type AlmacenesVisibles } from "@/lib/almacenes/permiso";

/**
 * El cajon de los movimientos que no dicen de que almacen son, cuando no hay ningun almacen por
 * omision que se los lleve. Existe para que sumar los almacenes de una sucursal nunca pierda un
 * movimiento: sin este cajon, prender un almacen y no marcarlo por omision haria desaparecer de
 * la vista "Todos" toda la historia anterior.
 */
export const SIN_ALMACEN = "sin-almacen";

export type AlmacenDeLectura = {
  /** El id del almacen, o SIN_ALMACEN para el cajon de arriba. */
  id: string;
  nombre: string;
  /**
   * Si este es el almacen por omision de la sucursal. Solo entonces se lleva ademas los
   * movimientos sin almacen, que son los de antes de que esto existiera.
   */
  absorbeLosSinAlmacen: boolean;
};

/**
 * Que almacen se esta mirando, o null para "todos".
 *
 * Devuelve null tambien cuando el almacen pedido no es de esa sucursal, y eso es a proposito:
 * un id tecleado a mano en la barra de direcciones no puede acabar mostrando el inventario de
 * otro negocio. Cae a "todos", que es lo que esa persona ya podia ver.
 *
 * Lo mismo con un almacen que esa persona no tiene marcado: cae a "todos", y su "todos" ya
 * viene recortado a los suyos (ver cajonesDeLectura). Teclear el id de la panaderia no es
 * manera de asomarse a la panaderia.
 */
export async function resolverAlmacenDeLectura(
  organizationId: string,
  sucursalId: string,
  warehouseId: string | null | undefined,
  cliente: Cliente = prisma,
  visibles: AlmacenesVisibles = null,
): Promise<AlmacenDeLectura | null> {
  if (!warehouseId) return null;

  // El recorte se hace contra la lista de la sucursal, no contra el conjunto crudo, porque la
  // regla es por interseccion: quien no tiene marcado ningun almacen DE ESTA sucursal no esta
  // restringida aqui. Ver lib/almacenes/permiso.ts.
  if (visibles) {
    const suyos = recortarALoSuyo(
      await almacenesDeLaSucursal(organizationId, sucursalId, cliente),
      visibles,
    );
    if (!suyos.some((a) => a.id === warehouseId)) return null;
  }

  const [almacen, sucursal] = await Promise.all([
    cliente.warehouse.findFirst({
      where: {
        id: warehouseId,
        organizationId,
        // Tiene que ser un almacen que esta sucursal de verdad tenga. Un almacen del negocio
        // que esta sucursal no usa no tiene existencia aqui que mostrar.
        sucursales: { some: { sucursalId } },
      },
      select: { id: true, name: true },
    }),
    cliente.sucursal.findFirst({
      where: { id: sucursalId, organizationId },
      select: { defaultWarehouseId: true },
    }),
  ]);

  if (!almacen) return null;
  return {
    id: almacen.id,
    nombre: almacen.name,
    absorbeLosSinAlmacen: sucursal?.defaultWarehouseId === almacen.id,
  };
}

/**
 * El filtro de base de datos para quedarse con los movimientos de ese almacen.
 *
 * Se devuelve pensado para meterse en un `AND: [...]`, no para esparcirse con `...`. La razon es
 * concreta: esto puede producir un `OR`, y varias consultas del kardex ya traen el suyo (el
 * filtro de producto-o-subreceta). Dos `OR` esparcidos en el mismo objeto no se suman: el
 * segundo pisa al primero y la consulta deja de filtrar lo que creias.
 *
 * `campo` existe para las requisiciones, donde el mismo renglon tiene el almacen de donde sale
 * (`warehouseId`) y el de donde entra (`destWarehouseId`).
 */
export function dondeElAlmacen(
  almacen: AlmacenDeLectura | null,
  campo: "warehouseId" | "destWarehouseId" = "warehouseId",
): Record<string, unknown> {
  if (!almacen) return {};
  if (almacen.id === SIN_ALMACEN) return { [campo]: null };
  if (!almacen.absorbeLosSinAlmacen) return { [campo]: almacen.id };
  return { OR: [{ [campo]: almacen.id }, { [campo]: null }] };
}

/**
 * Lo mismo, pero cuando la columna de almacen vive en una tabla padre (la transformacion manda
 * sobre sus porciones) o en una receta (el PLU manda sobre lo que descuenta la venta).
 */
export function dondeElAlmacenDe(
  relacion: string,
  almacen: AlmacenDeLectura | null,
  campo: "warehouseId" | "destWarehouseId" = "warehouseId",
): Record<string, unknown> {
  if (!almacen) return {};
  if (almacen.id === SIN_ALMACEN) return { [relacion]: { [campo]: null } };
  if (!almacen.absorbeLosSinAlmacen) return { [relacion]: { [campo]: almacen.id } };
  return {
    OR: [{ [relacion]: { [campo]: almacen.id } }, { [relacion]: { [campo]: null } }],
  };
}

/**
 * En cuantos pedazos hay que calcular la existencia de esta sucursal, y cuales.
 *
 * Esto no es un detalle: es lo que hace que la vista de "Todos" siga siendo cierta. Toda la
 * existencia teorica arranca del ULTIMO CONTEO, y desde que un conteo es de un almacen, "el
 * ultimo conteo de la sucursal" dejo de significar nada. Contar la panaderia un martes dejaba a
 * la sucursal entera anclada en ese conteo: la operacion se quedaba con lo que decia la hoja de
 * la panaderia y el resto desaparecia.
 *
 * Asi que "Todos" no es una consulta sin filtro: es la SUMA de cada almacen, cada uno anclado en
 * su propio conteo. Los cajones nunca se enciman y nunca dejan nada fuera:
 *
 *   - sin almacenes: un solo cajon, el de los movimientos sin almacen. Es exactamente lo que
 *     hacia la app antes de que esto existiera, y es el caso de todos los negocios hoy.
 *   - con un almacen por omision: ese cajon se lleva lo suyo Y lo que no dice de cual, asi que
 *     cubre todo solo.
 *   - sin almacen por omision: cada almacen su cajon, mas el cajon de los sin almacen, para que
 *     la historia vieja no se evapore.
 *
 * Pedir un almacen concreto devuelve ese y nada mas, que es el caso del filtro de la pantalla.
 */
export async function cajonesDeLectura(
  organizationId: string,
  sucursalId: string,
  warehouseId: string | null | undefined,
  cliente: Cliente = prisma,
  visibles: AlmacenesVisibles = null,
): Promise<AlmacenDeLectura[]> {
  if (warehouseId) {
    const uno = await resolverAlmacenDeLectura(
      organizationId,
      sucursalId,
      warehouseId,
      cliente,
      visibles,
    );
    // Un almacen pedido que no es de esta sucursal cae a "todos", igual que en el resolver: es
    // lo que esa persona ya podia ver, no una fuga.
    if (uno) return [uno];
  }

  const todos = await almacenesDeLaSucursal(organizationId, sucursalId, cliente);
  const almacenes = recortarALoSuyo(todos, visibles);
  const cajones: AlmacenDeLectura[] = almacenes.map((a) => ({
    id: a.id,
    nombre: a.nombre,
    absorbeLosSinAlmacen: a.esElPorOmision,
  }));

  // El cajon de los movimientos sin almacen es la historia de antes de que esto existiera, o
  // sea de la sucursal entera. A quien esta restringida a un almacen concreto no le toca: ese
  // cajon se agrega solo cuando esta viendo la sucursal completa. Si su almacen es el de por
  // omision, igual se lo lleva, porque lo absorbe.
  const estaRecortada = almacenes.length !== todos.length;
  if (!estaRecortada && !cajones.some((c) => c.absorbeLosSinAlmacen)) {
    cajones.push({ id: SIN_ALMACEN, nombre: "Sin almacen", absorbeLosSinAlmacen: false });
  }
  return cajones;
}

/**
 * El filtro de base de datos para los documentos que esta persona puede ver, sin pedir ninguno
 * en concreto.
 *
 * Es para las LISTAS: los conteos de Inventario, los que ofrece Auditoria. Devuelve `{}` cuando
 * no esta restringida, que es el camino de siempre y no cuesta ninguna consulta. Restringida,
 * arma el `OR` de sus cajones, con la misma regla de siempre --el almacen por omision se lleva
 * ademas los movimientos que no dicen de cual-- para que un conteo viejo no se le esconda a
 * quien si le toca.
 *
 * Igual que `dondeElAlmacen`, va dentro de un `AND: [...]` y nunca esparcido con `...`.
 */
export async function dondeLosAlmacenesVisibles(
  organizationId: string,
  sucursalId: string,
  visibles: AlmacenesVisibles,
  cliente: Cliente = prisma,
  campo: "warehouseId" | "destWarehouseId" = "warehouseId",
): Promise<Record<string, unknown>> {
  if (!visibles) return {};

  const cajones = await cajonesDeLectura(organizationId, sucursalId, null, cliente, visibles);
  return {
    OR: cajones.flatMap((c) =>
      c.id === SIN_ALMACEN
        ? [{ [campo]: null }]
        : c.absorbeLosSinAlmacen
          ? [{ [campo]: c.id }, { [campo]: null }]
          : [{ [campo]: c.id }],
    ),
  };
}

/**
 * El cajon al que pertenece un conteo, para saber contra que movimientos hay que cuadrarlo.
 *
 * Un conteo es la evidencia de su propio almacen, asi que no se valida contra la lista de la
 * sucursal: si la hoja dice que se conto la panaderia, se conto la panaderia, aunque hoy a esa
 * sucursal ya le hayan quitado ese almacen. Un conteo sin almacen es de antes de que esto
 * existiera y le toca el almacen por omision, o el cajon de los sin almacen cuando no hay.
 */
export function cajonDelConteo(
  defaultWarehouseId: string | null,
  conteoWarehouseId: string | null,
  nombre = "",
): AlmacenDeLectura {
  if (!conteoWarehouseId) {
    return defaultWarehouseId
      ? { id: defaultWarehouseId, nombre, absorbeLosSinAlmacen: true }
      : { id: SIN_ALMACEN, nombre: "Sin almacen", absorbeLosSinAlmacen: false };
  }
  return {
    id: conteoWarehouseId,
    nombre,
    absorbeLosSinAlmacen: conteoWarehouseId === defaultWarehouseId,
  };
}

/**
 * Los almacenes que esta sucursal tiene prendidos, para llenar un selector o un filtro.
 *
 * Sin recortar por persona: quien recorta es quien la llama, porque esta misma lista hace
 * falta COMPLETA para decidir el recorte (la regla es por interseccion, ver permiso.ts).
 */
export async function almacenesDeLaSucursal(
  organizationId: string,
  sucursalId: string,
  cliente: Cliente = prisma,
): Promise<{ id: string; nombre: string; esElPorOmision: boolean }[]> {
  const [almacenes, sucursal] = await Promise.all([
    cliente.warehouse.findMany({
      where: {
        organizationId,
        archivedAt: null,
        sucursales: { some: { sucursalId } },
      },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    cliente.sucursal.findFirst({
      where: { id: sucursalId, organizationId },
      select: { defaultWarehouseId: true },
    }),
  ]);

  return almacenes.map((a) => ({
    id: a.id,
    nombre: a.name,
    esElPorOmision: sucursal?.defaultWarehouseId === a.id,
  }));
}

/**
 * Los PLUs que se descuentan del almacen que se esta mirando.
 *
 * Es la misma regla de `dondeElAlmacen` pero aplicada a la receta, y hace falta en un solo lugar:
 * el consumo que el punto de venta lleva HOY y que todavia no es venta cargada. Esas filas vienen
 * del reporte del Analytics y no traen almacen, asi que el unico modo de repartirlas es por el
 * almacen que el PLU tiene hoy.
 *
 * Devuelve null cuando se estan mirando todos los almacenes: ahi no hay nada que filtrar y
 * construir el conjunto seria una consulta de mas.
 */
export async function recetasDelAlmacen(
  organizationId: string,
  almacen: AlmacenDeLectura | null,
  cliente: Cliente = prisma,
): Promise<Set<string> | null> {
  if (!almacen) return null;

  const recetas = await cliente.recipe.findMany({
    where: {
      organizationId,
      archivedAt: null,
      isMenuItem: true,
      ...(almacen.id === SIN_ALMACEN
        ? { warehouseId: null }
        : almacen.absorbeLosSinAlmacen
          ? { OR: [{ warehouseId: almacen.id }, { warehouseId: null }] }
          : { warehouseId: almacen.id }),
    },
    select: { id: true },
  });
  return new Set(recetas.map((r) => r.id));
}
