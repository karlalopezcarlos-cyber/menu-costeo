/**
 * Escoger almacen al capturar.
 *
 * Una sola regla, y es la que mantiene a las sucursales que no usan almacenes sin enterarse de
 * nada:
 *
 *   - sin almacenes: no se pregunta y no se guarda nada. Es el caso de los siete negocios hoy y
 *     la captura se ve exactamente igual que siempre.
 *   - con UN almacen: tampoco se pregunta -no hay nada que escoger- pero se estampa. Preguntar
 *     por una lista de uno es hacerle perder el tiempo a quien captura.
 *   - con DOS o mas: se pregunta y es obligatorio. Dejarlo opcional seria peor que no tenerlo:
 *     los movimientos sin almacen se irian al que este por omision y el saldo de la panaderia
 *     seria mentira sin que nadie lo note.
 *
 * El id que llega del formulario SIEMPRE se valida contra los almacenes de esa sucursal. Es un
 * dato que quien captura puede escribir a mano, igual que la cookie de sucursal, y tomarlo tal
 * cual dejaria meter una compra al almacen de otro negocio.
 *
 * Y contra los que esa PERSONA tiene marcados, que es la misma validacion una vuelta mas
 * adentro: la lista con la que se contesta "hay que elegir" y "ese almacen vale" ya viene
 * recortada, asi que quien solo ve la barra no puede meterle una compra a la panaderia ni
 * escribiendo el id a mano. Ver lib/almacenes/permiso.ts.
 */
import { prisma } from "@/lib/prisma";
import type { Cliente } from "@/lib/gente/sucursal";
import { almacenesDeLaSucursal } from "@/lib/almacenes/lectura";
import { recortarALoSuyo, type AlmacenesVisibles } from "@/lib/almacenes/permiso";

export type AlmacenParaCapturar = { id: string; nombre: string; esElPorOmision: boolean };

export type AlmacenesAlCapturar = {
  almacenes: AlmacenParaCapturar[];
  /** Si hay que mostrar el selector: solo con dos o mas. */
  hayQueElegir: boolean;
  /** Cual viene marcado de entrada, y el unico que hay cuando no hay que elegir. */
  porOmisionId: string | null;
  /**
   * Si la lista se recorto por los almacenes que esta persona tiene marcados.
   *
   * No cambia ninguna regla: existe para poder DECIRLO en pantalla. Quien queda restringida a
   * un solo almacen deja de ver el filtro -con uno no hay nada que filtrar- y sus numeros son
   * los de ese almacen, no los de la sucursal. Sin un letrero, la pregunta que llega es "por
   * que a Anali le sale otro numero que a mi".
   */
  recortada: boolean;
};

/** Lo que necesita una pantalla de captura para pintar (o no pintar) el selector. */
export async function almacenesAlCapturar(
  organizationId: string,
  sucursalId: string,
  cliente: Cliente = prisma,
  visibles: AlmacenesVisibles = null,
): Promise<AlmacenesAlCapturar> {
  const todos = await almacenesDeLaSucursal(organizationId, sucursalId, cliente);
  const almacenes = recortarALoSuyo(todos, visibles);
  const porOmision = almacenes.find((a) => a.esElPorOmision) ?? almacenes[0];
  return {
    almacenes,
    hayQueElegir: almacenes.length >= 2,
    porOmisionId: porOmision?.id ?? null,
    recortada: almacenes.length !== todos.length,
  };
}

/**
 * Con que almacen se guarda este movimiento, o por que no se puede guardar.
 *
 * Devuelve el error en vez de tronar, como el resto de las acciones del proyecto (ver
 * AvisoDeError): quien captura tiene que poder leer que le falta y arreglarlo sin perder lo que
 * ya escribio.
 */
export async function almacenAlGuardar(
  organizationId: string,
  sucursalId: string,
  elegido: string | null | undefined,
  cliente: Cliente = prisma,
  visibles: AlmacenesVisibles = null,
): Promise<{ error?: string; warehouseId?: string | null }> {
  const { almacenes, hayQueElegir, porOmisionId } = await almacenesAlCapturar(
    organizationId,
    sucursalId,
    cliente,
    visibles,
  );

  if (almacenes.length === 0) return { warehouseId: null };

  if (!elegido) {
    if (hayQueElegir) {
      return { error: "Escoge de que almacen es este movimiento." };
    }
    return { warehouseId: porOmisionId };
  }

  if (!almacenes.some((a) => a.id === elegido)) {
    return { error: "Ese almacen no es de esta sucursal, o no lo tienes asignado." };
  }
  return { warehouseId: elegido };
}

/**
 * Lo mismo para una captura de varios renglones, donde cada uno puede ir a un almacen distinto
 * (una compra, una requisicion). Se resuelven todos de un golpe para no consultar la lista de
 * almacenes una vez por renglon.
 */
export async function almacenesAlGuardarRenglones(
  organizationId: string,
  sucursalId: string,
  elegidos: (string | null | undefined)[],
  cliente: Cliente = prisma,
  visibles: AlmacenesVisibles = null,
): Promise<{ error?: string; warehouseIds?: (string | null)[] }> {
  const { almacenes, hayQueElegir, porOmisionId } = await almacenesAlCapturar(
    organizationId,
    sucursalId,
    cliente,
    visibles,
  );

  if (almacenes.length === 0) return { warehouseIds: elegidos.map(() => null) };

  const validos = new Set(almacenes.map((a) => a.id));
  const warehouseIds: (string | null)[] = [];
  for (const elegido of elegidos) {
    if (!elegido) {
      if (hayQueElegir) return { error: "Escoge de que almacen es cada renglon." };
      warehouseIds.push(porOmisionId);
      continue;
    }
    if (!validos.has(elegido)) {
      return { error: "Uno de los almacenes no es de esta sucursal, o no lo tienes asignado." };
    }
    warehouseIds.push(elegido);
  }
  return { warehouseIds };
}

/**
 * Los almacenes del NEGOCIO, para la receta.
 *
 * La receta es del negocio y no de una sucursal (`Recipe.organizationId`), asi que el almacen
 * del PLU se escoge de la lista completa. No hay "por omision" aqui: el por omision es un dato
 * de cada sucursal.
 *
 * Se recorta igual a lo que esa persona tiene marcado: mandar un PLU a la panaderia decide de
 * donde se descuenta cada vez que se vende, y quien no ve la panaderia no tiene por que poder
 * hacerlo. Aqui el recorte es contra la lista del negocio y no contra la de una sucursal, que
 * es la unica diferencia con la captura.
 */
export async function almacenesDelNegocio(
  organizationId: string,
  cliente: Cliente = prisma,
  visibles: AlmacenesVisibles = null,
): Promise<AlmacenParaCapturar[]> {
  const almacenes = await cliente.warehouse.findMany({
    where: { organizationId, archivedAt: null },
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  });
  return recortarALoSuyo(
    almacenes.map((a) => ({ id: a.id, nombre: a.name, esElPorOmision: false })),
    visibles,
  );
}

/**
 * Con que almacen se congela una venta.
 *
 * El almacen viene de la receta, que es del negocio entero, pero la venta es de UNA sucursal, y
 * no toda sucursal tiene todos los almacenes. Si el PLU apunta a PANADERIA y la venta es de una
 * sucursal que no tiene panaderia, estampar ese id dejaria la venta fuera de todos los cajones
 * de lectura -ni en un almacen de esa sucursal ni en el de los sin almacen- y el consumo
 * desapareceria del saldo sin que nadie lo note.
 *
 * Por eso: si la sucursal no tiene ese almacen, la venta se guarda sin almacen, que es el cajon
 * por omision. El platillo se descuenta igual; nada mas no se le atribuye a un almacen que ahi
 * no existe.
 */
export async function almacenDeLaVenta(
  organizationId: string,
  sucursalId: string,
  recetaWarehouseId: string | null | undefined,
  cliente: Cliente = prisma,
): Promise<string | null> {
  const tamiz = await tamizDeAlmacenesDeLaVenta(organizationId, sucursalId, cliente);
  return tamiz(recetaWarehouseId);
}

/**
 * Lo mismo para una carga de muchas ventas (un ticket, una importacion, la consolidacion del
 * Analytics): trae la lista de almacenes UNA vez y devuelve con que almacen se guarda cada
 * renglon. Sin esto seria una consulta por platillo vendido.
 */
export async function tamizDeAlmacenesDeLaVenta(
  organizationId: string,
  sucursalId: string,
  cliente: Cliente = prisma,
): Promise<(recetaWarehouseId: string | null | undefined) => string | null> {
  const almacenes = await almacenesDeLaSucursal(organizationId, sucursalId, cliente);
  const validos = new Set(almacenes.map((a) => a.id));
  return (recetaWarehouseId) =>
    recetaWarehouseId && validos.has(recetaWarehouseId) ? recetaWarehouseId : null;
}
