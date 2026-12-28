"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";

type Resultado = { error?: string };

/**
 * Tirar un archivo que nunca debio subirse.
 *
 * Pasa: alguien sube el reporte de una sucursal en otra. El lote se queda ahi para siempre
 * pidiendo que le vinculen 147 platillos que no son de ese negocio, y como nadie los va a
 * vincular, la lista de pendientes deja de servir --la unica forma de que una lista de
 * pendientes sirva es que se pueda vaciar--.
 *
 * SOLO se deja descartar un archivo del que no entro ni una venta. Uno que ya cargo ventas no
 * se tira: `DailySale.importBatchId` es opcional, asi que borrar el lote no se lleva las
 * ventas --les deja el campo en nulo y se quedan huerfanas, vivas pero sin de donde vinieron--.
 * Eso seria perder la historia en silencio, que es justo lo contrario de lo que hace falta. Si
 * un archivo ya cargo ventas, lo que toca es vincularle los nombres que faltan, o borrar el dia
 * desde la pantalla de ventas, que si sabe lo que esta borrando.
 */
export async function descartarArchivo(batchId: string): Promise<Resultado> {
  const user = await requireSucursalContext();

  const lote = await prisma.importBatch.findFirst({
    where: { id: batchId, sucursalId: user.sucursalId },
    select: { id: true, fileName: true, _count: { select: { dailySales: true } } },
  });
  if (!lote) return { error: "Ese archivo ya no existe." };

  if (lote._count.dailySales > 0) {
    return {
      error:
        `De "${lote.fileName}" ya entraron ${lote._count.dailySales} ventas, asi que no se ` +
        `puede descartar: se llevaria la huella de donde salieron. Vincula los nombres que ` +
        `faltan, o borra el dia desde Ventas.`,
    };
  }

  // Los renglones se van solos: ImportRow cuelga del lote con borrado en cascada.
  await prisma.importBatch.delete({ where: { id: lote.id } });

  revalidatePath("/sales/pendientes");
  revalidatePath("/sales");
  return {};
}
