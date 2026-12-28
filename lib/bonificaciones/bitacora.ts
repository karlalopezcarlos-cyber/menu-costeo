import { prisma } from "@/lib/prisma";
import type { Prisma, BonificacionActivityType } from "@/generated/prisma/client";

/**
 * La bitacora de una bonificacion.
 *
 * Misma razon que en las compras: esto mueve existencia de verdad. Una entrada de mercancia que
 * nadie pago es justo la que hay que poder explicar despues, y la que mas tentacion da de
 * inventar. Sin bitacora, nueve kilos que aparecieron en la bodega son anonimos.
 *
 * Los mensajes se guardan ya redactados a proposito. Si se guardaran los ids y se armara el
 * texto al leerlo, un producto renombrado o un proveedor borrado cambiarian lo que dice la
 * bitacora de hace seis meses, y entonces no es bitacora.
 *
 * Lo que NO tiene, a diferencia de la de compras, es reconstruccion del registro a partir de los
 * renglones: la tabla nace con este modulo, asi que no hay una sola bonificacion anterior a la
 * bitacora que reconstruir.
 */

export type EntradaBitacora = {
  id: string;
  tipo: BonificacionActivityType;
  mensaje: string;
  quien: string;
  cuando: Date;
};

type Cliente = Prisma.TransactionClient | typeof prisma;

export async function anotarEnBitacora(
  cliente: Cliente,
  datos: {
    organizationId: string;
    sucursalId: string;
    folio: number;
    type: BonificacionActivityType;
    message: string;
    createdByUserId: string | null;
  },
): Promise<void> {
  // De que lado estamos. Se pregunta por identidad y no por la forma del objeto: la `tx` de
  // Prisma tambien responde a `"$transaction" in cliente`, asi que ese atajo daria "suelto"
  // siempre. Ver lib/purchases/bitacora.ts, que explica el porque completo.
  const sueltoEnSuPropiaConexion = cliente === prisma;

  // Suelto, la anotacion no tumba la operacion: la bonificacion ya se guardo bien y perder un
  // renglon de historial es mucho menos grave que tirar la captura.
  if (sueltoEnSuPropiaConexion) {
    try {
      await cliente.bonificacionActivity.create({ data: datos });
    } catch (error) {
      console.error("No se pudo anotar en la bitacora de la bonificacion:", error);
    }
    return;
  }

  // Dentro de una transaccion eso no se puede, aunque se quiera: en Postgres un comando que
  // falla aborta la transaccion entera, asi que si este INSERT truena, la bonificacion se cae
  // con el, se trague el error o no. Por eso aqui el error sale a la superficie diciendo de
  // donde viene, en vez de dejar que el COMMIT se vuelva ROLLBACK sin una sola queja.
  try {
    await cliente.bonificacionActivity.create({ data: datos });
  } catch (error) {
    console.error("No se pudo anotar en la bitacora de la bonificacion:", error);
    throw new Error(
      "No se pudo anotar en la bitacora de la bonificacion, y sin esa anotacion no se guarda nada. El detalle esta en el log.",
      { cause: error },
    );
  }
}

function nombreDe(usuario: { name: string | null; email: string } | null): string {
  if (!usuario) return "Alguien que ya no esta en el sistema";
  return usuario.name?.trim() || usuario.email;
}

export async function cargarBitacora(
  organizationId: string,
  sucursalId: string,
  folio: number,
): Promise<EntradaBitacora[]> {
  const anotaciones = await prisma.bonificacionActivity.findMany({
    where: { organizationId, sucursalId, folio },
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
