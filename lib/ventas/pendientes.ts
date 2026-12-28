/**
 * Lo que una importacion de ventas dejo sin reconocer.
 *
 * Cuando se sube un archivo de ventas, cada renglon cuyo nombre no coincide con ninguna
 * vinculacion queda en PENDING y su dinero NO entra a ningun lado: ni a las ventas del dia, ni
 * al costo de ventas, ni al descuento de inventario. La pantalla de revision del lote los
 * ensena y deja resolverlos, pero se llega a ella por una direccion con el id del lote adentro:
 * en cuanto se cierra esa pestania, los pendientes dejan de existir para quien los tiene que
 * atender.
 *
 * Eso se aguantaba cuando cada archivo lo subia una persona que estaba ahi mirando. Ya no: la
 * bajada automatica de Soft Restaurant crea lotes de madrugada y nadie los revisa. El dia que
 * se escribio esto habia $907 de la venta de ayer esperando en un lote que nadie habia abierto.
 *
 * Por eso esto existe: una lista por sucursal de lo que esta esperando, sin tener que acordarse
 * de ninguna direccion.
 */
import { prisma } from "@/lib/prisma";
import type { Cliente } from "@/lib/gente/sucursal";

export type ArchivoPendiente = {
  batchId: string;
  fileName: string;
  subidoEn: Date;
  subidoPor: string | null;
  /** Cuantos nombres distintos hay que decidir: eso es el trabajo real, no los renglones. */
  nombres: number;
  renglones: number;
  piezas: number;
  /** Lo que ese archivo trae y no se esta contando en ningun lado. */
  importe: number;
  /** El dia mas viejo y el mas nuevo de lo pendiente, para saber de cuando es. */
  desde: Date | null;
  hasta: Date | null;
  /**
   * Cuantas ventas de ese archivo SI entraron.
   *
   * Es lo que decide si el archivo se puede descartar: uno con ventas adentro no se toca, nada
   * mas se le vinculan los nombres que faltan.
   */
  ventasCargadas: number;
};

/**
 * Cuantos nombres distintos estan esperando en esta sucursal.
 *
 * Aparte de `cargarPendientesDeVincular` y no sacado de el, porque esto se pide desde pantallas
 * que no van a ensenar la lista --nomas el numerito-- y no tiene caso traerse los renglones
 * para contarlos. Es una sola consulta y no crece con el tamanio del archivo.
 */
export async function contarNombresPendientes(
  sucursalId: string,
  cliente: Cliente = prisma,
): Promise<number> {
  const nombres = await cliente.importRow.findMany({
    where: { status: "PENDING", importBatch: { sucursalId } },
    select: { normalizedName: true },
    distinct: ["normalizedName"],
  });
  return nombres.length;
}

/**
 * Los archivos de esta sucursal que dejaron algo sin reconocer, del mas nuevo al mas viejo.
 *
 * Se traen los renglones pendientes y se agrupan aqui en vez de pedirle a la base un conteo por
 * lote: son pocos por definicion --un pendiente es trabajo que alguien tiene que hacer a mano,
 * asi que si fueran miles el problema seria otro-- y asi la sumatoria de piezas y dinero sale
 * de la misma lectura en lugar de tres consultas mas por archivo.
 */
export async function cargarPendientesDeVincular(
  sucursalId: string,
  cliente: Cliente = prisma,
): Promise<ArchivoPendiente[]> {
  const lotes = await cliente.importBatch.findMany({
    where: { sucursalId, rows: { some: { status: "PENDING" } } },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      fileName: true,
      createdAt: true,
      uploadedBy: { select: { name: true, email: true } },
      _count: { select: { dailySales: true } },
      rows: {
        where: { status: "PENDING" },
        select: { normalizedName: true, quantitySold: true, unitPrice: true, date: true },
      },
    },
  });

  return lotes.map((lote) => {
    const nombres = new Set<string>();
    let piezas = 0;
    let importe = 0;
    let desde: Date | null = null;
    let hasta: Date | null = null;

    for (const fila of lote.rows) {
      nombres.add(fila.normalizedName);
      const cantidad = Number(fila.quantitySold);
      piezas += cantidad;
      importe += cantidad * Number(fila.unitPrice);
      if (fila.date) {
        if (!desde || fila.date < desde) desde = fila.date;
        if (!hasta || fila.date > hasta) hasta = fila.date;
      }
    }

    return {
      batchId: lote.id,
      fileName: lote.fileName,
      subidoEn: lote.createdAt,
      subidoPor: lote.uploadedBy?.name?.trim() || lote.uploadedBy?.email || null,
      nombres: nombres.size,
      renglones: lote.rows.length,
      piezas,
      importe,
      desde,
      hasta,
      ventasCargadas: lote._count.dailySales,
    };
  });
}
