import { prisma } from "@/lib/prisma";
import type { Prisma, NotaDeCreditoActivityType } from "@/generated/prisma/client";

/**
 * La bitacora de una nota de credito.
 *
 * Misma razon que en compras y bonificaciones, y aqui con mas filo: una nota de credito saca
 * mercancia del inventario Y baja lo que se le debe al proveedor. Son las dos cosas que mas
 * tentacion dan de arreglar a mano, asi que cada una tiene que poder explicarse despues.
 *
 * Los mensajes se guardan ya redactados a proposito. Si se guardaran los ids y se armara el
 * texto al leerlo, un producto renombrado o un proveedor borrado cambiarian lo que dice la
 * bitacora de hace seis meses, y entonces no es bitacora.
 *
 * A diferencia de la de bonificaciones, esta cuelga del id de la nota y no de (org, sucursal,
 * folio): la nota es UN registro con renglones adentro, asi que hay a donde colgarla, y la
 * cascada se encarga de que borrar la nota no deje bitacora huerfana.
 */

export type EntradaBitacora = {
  id: string;
  tipo: NotaDeCreditoActivityType;
  mensaje: string;
  quien: string;
  cuando: Date;
};

type Cliente = Prisma.TransactionClient | typeof prisma;

export async function anotarEnBitacora(
  cliente: Cliente,
  datos: {
    notaId: string;
    type: NotaDeCreditoActivityType;
    message: string;
    createdByUserId: string | null;
  },
): Promise<void> {
  // De que lado estamos. Se pregunta por identidad y no por la forma del objeto: la `tx` de
  // Prisma tambien responde a `"$transaction" in cliente`, asi que ese atajo daria "suelto"
  // siempre. Ver lib/purchases/bitacora.ts, que explica el porque completo.
  const sueltoEnSuPropiaConexion = cliente === prisma;

  // Suelto, la anotacion no tumba la operacion: la nota ya se guardo bien y perder un renglon
  // de historial es menos grave que tirar la captura.
  if (sueltoEnSuPropiaConexion) {
    try {
      await cliente.notaDeCreditoActivity.create({ data: datos });
    } catch (error) {
      console.error("No se pudo anotar en la bitacora de la nota de credito:", error);
    }
    return;
  }

  // Dentro de una transaccion eso no se puede, aunque se quiera: en Postgres un comando que
  // falla aborta la transaccion entera, asi que si este INSERT truena, la nota se cae con el,
  // se trague el error o no. Por eso aqui el error sale a la superficie diciendo de donde
  // viene, en vez de dejar que el COMMIT se vuelva ROLLBACK sin una sola queja.
  try {
    await cliente.notaDeCreditoActivity.create({ data: datos });
  } catch (error) {
    console.error("No se pudo anotar en la bitacora de la nota de credito:", error);
    throw new Error(
      "No se pudo anotar en la bitacora de la nota de credito, y sin esa anotacion no se guarda nada. El detalle esta en el log.",
      { cause: error },
    );
  }
}

function nombreDe(usuario: { name: string | null; email: string } | null): string {
  if (!usuario) return "Alguien que ya no esta en el sistema";
  return usuario.name?.trim() || usuario.email;
}

export async function cargarBitacora(notaId: string): Promise<EntradaBitacora[]> {
  const anotaciones = await prisma.notaDeCreditoActivity.findMany({
    where: { notaId },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      type: true,
      message: true,
      createdAt: true,
      createdBy: { select: { name: true, email: true } },
    },
  });

  return anotaciones.map((a) => ({
    id: a.id,
    tipo: a.type,
    mensaje: a.message,
    quien: nombreDe(a.createdBy),
    cuando: a.createdAt,
  }));
}
