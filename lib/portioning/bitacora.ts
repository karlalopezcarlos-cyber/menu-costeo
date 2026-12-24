import { prisma } from "@/lib/prisma";
import { ZONA_HORARIA } from "@/lib/format";
import type { Prisma, PortioningActivityType } from "@/generated/prisma/client";

/**
 * La bitacora de una tablajeria.
 *
 * Es la hermana de la de compras (lib/purchases/bitacora.ts) y existe por la misma razon,
 * llevada un paso mas lejos: el costo de una porcion no sale de ninguna factura, sale de aqui.
 * Cuando alguien corrige cuanto camaron entro, cambia el costo de cada platillo que lleva esa
 * porcion. Sin saber quien lo movio, la correccion no se puede aclarar con nadie.
 *
 * Los mensajes se guardan ya redactados, igual que alla: si se guardaran ids y el texto se
 * armara al leerlo, un producto renombrado cambiaria lo que dice la bitacora de hace seis
 * meses, y entonces no es bitacora.
 */

export type EntradaBitacora = {
  id: string;
  tipo: PortioningActivityType;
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
    type: PortioningActivityType;
    message: string;
    createdByUserId: string | null;
  },
): Promise<void> {
  // La bitacora nunca tumba la operacion: si falla la anotacion, la transformacion ya se
  // guardo bien, y perder un renglon de historial es mucho menos grave que tirar la captura.
  try {
    await cliente.portioningActivity.create({ data: datos });
  } catch (error) {
    console.error("No se pudo anotar en la bitacora de la tablajeria:", error);
  }
}

function nombreDe(usuario: { name: string | null; email: string } | null): string {
  if (!usuario) return "Alguien que ya no esta en el sistema";
  return usuario.name?.trim() || usuario.email;
}

/**
 * Lo que hay que mostrar de una transformacion.
 *
 * Cuando el folio no tiene anotaciones --toda transformacion anterior a esta bitacora-- se
 * reconstruye el registro a partir de la propia transformacion, que siempre ha guardado quien
 * la creo y cuando. No es el historial completo, y por eso se devuelve marcado como
 * reconstruido en vez de hacerlo pasar por bitacora.
 */
export async function cargarBitacora(
  organizationId: string,
  folio: number,
  entrada: { createdAt: Date; createdBy: { name: string | null; email: string } | null } | null,
): Promise<{ entradas: EntradaBitacora[]; reconstruida: boolean }> {
  const anotaciones = await prisma.portioningActivity.findMany({
    where: { organizationId, folio },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      type: true,
      message: true,
      createdAt: true,
      createdBy: { select: { name: true, email: true } },
    },
  });

  if (anotaciones.length > 0) {
    return {
      entradas: anotaciones.map((a) => ({
        id: a.id,
        tipo: a.type,
        mensaje: a.message,
        quien: nombreDe(a.createdBy),
        cuando: a.createdAt,
      })),
      reconstruida: false,
    };
  }

  if (!entrada) return { entradas: [], reconstruida: true };

  return {
    entradas: [
      {
        id: "reconstruida",
        tipo: "REGISTRADA",
        mensaje: "Registro esta transformacion.",
        quien: nombreDe(entrada.createdBy),
        cuando: entrada.createdAt,
      },
    ],
    reconstruida: true,
  };
}

/** Fecha y hora de la bitacora, en la hora del negocio (ej. "23/12/26, 9:47 p.m."). */
export function momento(valor: Date): string {
  return valor.toLocaleString("es-MX", {
    timeZone: ZONA_HORARIA,
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
    hour: "numeric",
    minute: "2-digit",
  });
}

/**
 * El texto de una edicion: que cambio y de que a que.
 *
 * "Edito la transformacion" no sirve para nada seis meses despues. Lo que se necesita saber es
 * que lo que entro paso de 3.135 a 4.5 KG, porque eso es lo que movio el costo de la porcion.
 */
export function describirCambios(
  cambios: { campo: string; antes: string; despues: string }[],
): string | null {
  const reales = cambios.filter((c) => c.antes !== c.despues);
  if (reales.length === 0) return null;
  return reales.map((c) => `${c.campo}: ${c.antes || "(vacio)"} → ${c.despues || "(vacio)"}`).join(" · ");
}

/** Una fecha pura (@db.Date) como se escribe en la bitacora. Se lee en UTC, no en la zona. */
export function fechaDeTransformacion(valor: Date): string {
  return valor.toLocaleDateString("es-MX", { timeZone: "UTC" });
}
