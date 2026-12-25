import { prisma } from "@/lib/prisma";
import type { AccountActivityType, Prisma } from "@/generated/prisma/client";

/**
 * La bitacora de las cuentas.
 *
 * Aqui se mueve dinero, y el dinero es lo unico de la app que alguien podria querer mover sin
 * que se note. Por eso cada movimiento, cada traspaso, cada borrado y cada conciliacion dejan
 * un renglon con nombre y hora, y por eso la bitacora no se puede editar ni borrar desde la
 * app: se borra el movimiento, nunca su huella.
 *
 * Los mensajes se guardan ya redactados, igual que en compras: si se armaran al leerlos, una
 * cuenta renombrada cambiaria lo que dice la bitacora de hace medio ano.
 */

export type EntradaBitacoraCuenta = {
  id: string;
  tipo: AccountActivityType;
  mensaje: string;
  cuenta: string;
  quien: string;
  cuando: Date;
};

type Cliente = Prisma.TransactionClient | typeof prisma;

export async function anotarEnCuenta(
  cliente: Cliente,
  datos: {
    organizationId: string;
    sucursalId: string;
    accountId: string | null;
    type: AccountActivityType;
    message: string;
    createdByUserId: string | null;
  },
): Promise<void> {
  // De que lado estamos, que es lo que cambia por completo lo que se puede prometer aqui. Se
  // pregunta por identidad y no por la forma del objeto: la `tx` de Prisma tambien responde a
  // `"$transaction" in cliente`, asi que ese atajo daria "suelto" siempre y dejaria el
  // problema de abajo intacto y sin ruido.
  const sueltoEnSuPropiaConexion = cliente === prisma;

  // Suelto, una anotacion que falla no tumba la operacion: el movimiento ya quedo guardado
  // por su cuenta y perder un renglon de historial es menos grave que tirar lo que la
  // persona hizo.
  if (sueltoEnSuPropiaConexion) {
    try {
      await cliente.accountActivity.create({ data: datos });
    } catch (error) {
      console.error("No se pudo anotar en la bitacora de la cuenta:", error);
    }
    return;
  }

  // Dentro de una transaccion no existe esa opcion, por mas que se quiera: en Postgres un
  // comando que falla aborta la transaccion entera, asi que si este INSERT truena, el
  // movimiento se cae con el, se trague el error o no. Tragarselo solo cambia como se entera
  // uno, y para mal: lo que venga despues revienta con "current transaction is aborted"
  // hablando de otra cosa, y si no viene nada, el COMMIT se vuelve ROLLBACK sin una sola
  // queja y la app dice que guardo algo que no guardo. Por eso aqui el error sale a la
  // superficie diciendo de donde viene.
  try {
    await cliente.accountActivity.create({ data: datos });
  } catch (error) {
    // El detalle se queda en el log: el mensaje de Prisma trae la consulta entera y eso no se
    // le ensena a nadie en pantalla. Lo que si sale a la pantalla dice de que murio todo.
    console.error("No se pudo anotar en la bitacora de la cuenta:", error);
    throw new Error(
      "No se pudo anotar en la bitacora de la cuenta, y sin esa anotacion no se guarda nada. El detalle esta en el log.",
      { cause: error },
    );
  }
}

/** La bitacora de una cuenta, o la de todas las que la sucursal ve si no se pasa cuenta. */
export async function cargarBitacoraDeCuentas(
  organizationId: string,
  cuentaIds: string[],
  limite = 300,
): Promise<EntradaBitacoraCuenta[]> {
  if (cuentaIds.length === 0) return [];
  const filas = await prisma.accountActivity.findMany({
    // Los renglones sin cuenta son los de cuentas ya borradas: entran igual, porque si no,
    // borrar una cuenta seguiria desapareciendo su historial de la pantalla aunque siga en la
    // base. Van acotados a la organizacion, como todo lo demas.
    where: { organizationId, OR: [{ accountId: { in: cuentaIds } }, { accountId: null }] },
    orderBy: { createdAt: "desc" },
    take: limite,
    select: {
      id: true,
      type: true,
      message: true,
      createdAt: true,
      account: { select: { name: true } },
      createdBy: { select: { name: true, email: true } },
    },
  });

  return filas.map((f) => ({
    id: f.id,
    tipo: f.type,
    mensaje: f.message,
    cuenta: f.account?.name ?? "Cuenta borrada",
    quien: f.createdBy?.name?.trim() || f.createdBy?.email || "Alguien que ya no esta en el sistema",
    cuando: f.createdAt,
  }));
}
