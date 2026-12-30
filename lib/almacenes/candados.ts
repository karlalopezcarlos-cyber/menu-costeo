/**
 * Lo que no se puede hacer con un almacen que ya tiene algo adentro.
 *
 * Los dos candados de aqui protegen la misma cosa, que es la unica que de verdad se puede
 * romper: que exista mercancia que la pantalla ya no sume. Ninguno de los dos borra nada --un
 * almacen apagado conserva sus movimientos-- pero los dos pueden sacar existencia de la vista:
 *
 *   - apagar un almacen, o quitarselo a una sucursal, lo saca de `almacenesDeLaSucursal`, y con
 *     el se va su existencia del "Todos" de esa sucursal. El kardex de hace tres meses sigue
 *     diciendo de donde salio cada cosa, pero el saldo de hoy baja y nadie sabe por que.
 *   - cambiar el almacen por omision de una sucursal MUEVE la historia que no dice de que
 *     almacen es --meses de compras, mermas y conteos-- del almacen viejo al nuevo, sin tocar
 *     un solo renglon y sin avisar. Ver lib/almacenes/lectura.ts: esa es justo la regla que
 *     dejo que prender almacenes no migrara nada.
 *
 * Por eso se preguntan antes y se contestan con el nombre de lo que estorba, no con un "no se
 * puede": quien lo esta haciendo tiene que saber que vaciar primero.
 */
import { prisma } from "@/lib/prisma";
import type { Cliente } from "@/lib/gente/sucursal";
import { computeInventarioAlCorte } from "@/lib/kardex";
import { todayDateInputValue } from "@/lib/date-inputs";

/** Cuantos nombres de articulo se alcanzan a mencionar en el mensaje antes de decir "y N mas". */
const CUANTOS_SE_NOMBRAN = 3;

/** Lo que queda en un almacen, por sucursal, para poder decirlo con nombre y apellido. */
export type ExistenciaQueEstorba = { sucursalId: string; sucursalName: string; articulos: string[] };

/**
 * Que le queda adentro a un almacen, sucursal por sucursal.
 *
 * Se calcula con el mismo motor que la pantalla de Existencias y no con una consulta aparte, a
 * proposito: si el candado contara de otra forma que la pantalla, habria un almacen que la
 * pantalla dice vacio y el candado dice lleno, y nadie sabria a cual creerle.
 *
 * `sucursalIds` acota a una sola sucursal cuando lo que se esta haciendo es quitarselo a ella
 * (ahi no importa lo que tenga en las demas).
 */
export async function existenciaEnElAlmacen(
  organizationId: string,
  warehouseId: string,
  sucursalIds: string[] | null = null,
  cliente: Cliente = prisma,
): Promise<ExistenciaQueEstorba[]> {
  const enlaces = await cliente.warehouseSucursal.findMany({
    where: {
      warehouseId,
      ...(sucursalIds ? { sucursalId: { in: sucursalIds } } : {}),
      sucursal: { organizationId },
    },
    select: { sucursalId: true, sucursal: { select: { name: true } } },
  });
  if (enlaces.length === 0) return [];

  const hoy = todayDateInputValue();
  const porSucursal = await Promise.all(
    enlaces.map(async (e) => {
      const corte = await computeInventarioAlCorte(
        organizationId,
        e.sucursalId,
        hoy,
        { warehouseId },
        cliente,
      );
      // Cero exacto no existe con decimales que vienen de conversiones de unidad: lo que se
      // persigue es mercancia de verdad, no el residuo de dividir un kilo entre tres.
      const articulos = corte.rows
        .filter((r) => Math.abs(r.saldo) > 0.0001)
        .map((r) => r.articuloNombre);
      return { sucursalId: e.sucursalId, sucursalName: e.sucursal.name, articulos };
    }),
  );
  return porSucursal.filter((s) => s.articulos.length > 0);
}

/** "Camaron, Harina y 4 mas", para que el mensaje diga que hay que vaciar. */
function enumerar(articulos: string[]): string {
  const primeros = articulos.slice(0, CUANTOS_SE_NOMBRAN).join(", ");
  const resto = articulos.length - CUANTOS_SE_NOMBRAN;
  return resto > 0 ? `${primeros} y ${resto} mas` : primeros;
}

/**
 * Si se puede apagar un almacen, o quitarselo a una sucursal.
 *
 * `sucursalIds` null pregunta por todas las sucursales que lo tengan (apagarlo); con una
 * sucursal pregunta solo por esa (quitarselo a ella).
 */
export async function puedeVaciarseElAlmacen(
  organizationId: string,
  warehouseId: string,
  sucursalIds: string[] | null = null,
  cliente: Cliente = prisma,
): Promise<{ error?: string }> {
  const estorbos = await existenciaEnElAlmacen(organizationId, warehouseId, sucursalIds, cliente);
  if (estorbos.length === 0) return {};

  const detalle = estorbos
    .map((e) => `${e.sucursalName} (${enumerar(e.articulos)})`)
    .join("; ");
  return {
    error:
      `Todavia tiene existencia: ${detalle}. Sacala con un traspaso o una merma, o levanta un ` +
      `conteo en cero, y vuelve a intentarlo. Si se apaga asi, esa mercancia deja de sumar en ` +
      `el inventario de la sucursal y el saldo baja sin que nadie sepa por que.`,
  };
}

/**
 * Si un traspaso dentro de la misma sucursal mueve algo de verdad.
 *
 * Un traspaso de la barra a la barra es un documento que descuenta y abona el mismo cajon: no
 * mueve nada y ensucia el kardex con dos renglones que se anulan. Y uno sin almacenes es un
 * traspaso de la sucursal a si misma sin decir de donde a donde, que es todavia peor: tampoco
 * mueve nada y ademas parece que si.
 *
 * Es puro, sin base de datos, para poder probarse: los almacenes ya vienen validados contra la
 * sucursal y contra la persona desde `almacenAlGuardar`.
 */
export function puedeTraspasarseEntreAlmacenes(
  origen: string | null | undefined,
  destino: string | null | undefined,
): { error?: string } {
  if (!origen || !destino) {
    return {
      error:
        "Un traspaso dentro de la misma sucursal necesita dos almacenes: de cual sale y a cual entra.",
    };
  }
  if (origen === destino) {
    return { error: "El almacen de origen y el de destino son el mismo: eso no mueve nada." };
  }
  return {};
}

/**
 * Si se puede cambiar el almacen por omision de una sucursal.
 *
 * Ponerlo la PRIMERA vez es justo la migracion que se busca: la sucursal que ya venia operando
 * crea su almacen, lo deja por omision, y sus meses de historia se leen como de ahi. Eso se
 * permite siempre.
 *
 * Quitarlo tambien: la historia sin almacen no se pierde, se cae al cajon "Sin almacen", que
 * sigue sumando en el "Todos" de la sucursal (ver cajonesDeLectura). Se ve raro, pero no miente.
 *
 * Lo que se niega es MOVERLO de un almacen a otro teniendo historia sin almacen, porque eso si
 * se lleva meses de compras, mermas y conteos de un almacen al otro en silencio: el saldo de la
 * operacion se vacia, el de la panaderia se infla, y no queda registro de que paso.
 */
export async function puedeCambiarElPorOmision(
  organizationId: string,
  sucursalId: string,
  actual: string | null,
  nuevo: string | null,
  cliente: Cliente = prisma,
): Promise<{ error?: string }> {
  if (actual === nuevo) return {};
  if (actual === null || nuevo === null) return {};

  const conQue = await hayHistoriaSinAlmacen(sucursalId, cliente);
  if (!conQue) return {};

  return {
    error:
      `Esta sucursal tiene ${conQue} sin almacen, de antes de que los almacenes existieran. Esa ` +
      `historia la lee hoy el almacen que esta por omision, asi que cambiarlo se la pasaria ` +
      `entera al nuevo: un almacen se vaciaria y el otro se inflaria, sin dejar rastro. Si de ` +
      `verdad hay que cambiarlo, quita primero el por omision, revisa los saldos, y ponlo despues.`,
  };
}

/**
 * Si esta sucursal tiene movimientos que no dicen de que almacen son, y de que tipo.
 *
 * Se pregunta tabla por tabla y se corta en la primera que conteste, porque la respuesta util es
 * "si, y son compras": un numero exacto no cambiaria la decision y costaria contar millones de
 * renglones. Estan TODAS las tablas que mueven inventario, no una muestra: basta con que a una
 * se le mueva la historia para que el saldo mienta. Si algun dia nace otra, va aqui tambien.
 */
async function hayHistoriaSinAlmacen(
  sucursalId: string,
  cliente: Cliente = prisma,
): Promise<string | null> {
  const donde = { sucursalId, warehouseId: null };

  if (await cliente.inventoryCount.findFirst({ where: donde, select: { id: true } })) {
    return "conteos de inventario";
  }
  if (await cliente.purchase.findFirst({ where: donde, select: { id: true } })) return "compras";
  if (await cliente.bonificacion.findFirst({ where: donde, select: { id: true } })) {
    return "bonificaciones";
  }
  if (
    await cliente.notaDeCreditoItem.findFirst({
      where: { warehouseId: null, nota: { sucursalId } },
      select: { id: true },
    })
  ) {
    return "notas de credito";
  }
  if (await cliente.wasteEntry.findFirst({ where: donde, select: { id: true } })) {
    return "consumos y mermas";
  }
  if (await cliente.productionEntry.findFirst({ where: donde, select: { id: true } })) {
    return "producciones";
  }
  if (await cliente.portioningEntry.findFirst({ where: donde, select: { id: true } })) {
    return "transformaciones";
  }
  if (await cliente.dailySale.findFirst({ where: donde, select: { id: true } })) return "ventas";
  if (
    await cliente.requisicionItem.findFirst({
      where: {
        OR: [
          { warehouseId: null, requisicion: { fromSucursalId: sucursalId } },
          { destWarehouseId: null, requisicion: { toSucursalId: sucursalId } },
        ],
      },
      select: { id: true },
    })
  ) {
    return "traspasos";
  }
  return null;
}
