import type { Prisma } from "@/generated/prisma/client";
import { revisarPeriodoAbierto } from "@/lib/cierres";
import { anotarEnCuenta } from "@/lib/cuentas/bitacora";
import { etiquetaDeCuenta } from "@/lib/cuentas/cuentas";
import { formatMoney } from "@/lib/format";

export type ContextoDeBorrado = {
  organizationId: string;
  sucursalId: string;
  userId: string;
};

export type ResultadoDeBorrado = { error?: string; borrados?: number };

/**
 * Quita varios gastos de un mismo papel, con sus salidas de dinero y su nota en la bitacora.
 *
 * Recibe la transaccion en vez de abrirla: media factura borrada es peor que no haber borrado
 * nada, porque nadie se da cuenta, asi que todo esto tiene que vivir en una sola. Que la
 * transaccion venga de fuera ademas permite probarlo contra la base de verdad y revertirlo.
 *
 * Las dos razones por las que un gasto no se puede borrar --que sea la comision de un deposito
 * de venta, o que su salida de dinero ya este conciliada contra el estado de cuenta-- se
 * revisan antes de tocar nada, y basta con que una se cumpla en un solo renglon para que no se
 * borre ninguno.
 */
export async function quitarGastosDeUnPapel(
  tx: Prisma.TransactionClient,
  ctx: ContextoDeBorrado,
  expenseIds: string[],
): Promise<ResultadoDeBorrado> {
  const ids = [...new Set((expenseIds ?? []).filter((id) => typeof id === "string" && id))];
  if (ids.length === 0) return { error: "No llego ningun gasto que borrar." };
  // Los mensajes se dicen en singular cuando es un solo gasto: esta misma funcion atiende al
  // boton de un renglon y al de la factura completa, y "alguno de esos gastos" suena a que se
  // iban a borrar varios cuando era uno.
  const uno = ids.length === 1;

  const gastos = await tx.expense.findMany({
    where: { id: { in: ids }, sucursalId: ctx.sucursalId },
    select: { id: true, concept: true, date: true },
  });
  if (gastos.length !== ids.length) {
    return {
      error: uno
        ? "Ese gasto ya no existe o no es de esta sucursal. Recarga la pantalla."
        : "Alguno de esos gastos ya no existe o no es de esta sucursal. Recarga la pantalla.",
    };
  }

  // Por aqui pasan los dos botones de borrar --el del renglon y el de la factura completa--, asi
  // que el candado del periodo se revisa una sola vez y cubre a los dos.
  const cerrado = await revisarPeriodoAbierto(
    ctx.sucursalId,
    gastos.map((g) => g.date),
    uno ? "Ese gasto" : "Alguno de esos gastos",
    tx,
  );
  if (cerrado) return { error: cerrado };

  const comision = await tx.saleDeposit.findFirst({
    where: { commissionExpenseId: { in: ids } },
    select: { date: true },
  });
  if (comision) {
    const dia = comision.date.toLocaleDateString("es-MX", {
      timeZone: "UTC",
      day: "numeric",
      month: "long",
    });
    return {
      error: `${
        uno ? "Este gasto es" : "Uno de esos gastos es"
      } la comision del deposito de la venta del ${dia}. Se quita deshaciendo ese deposito desde Ventas por dia.`,
    };
  }

  const egresos = await tx.accountMovement.findMany({
    where: { expenseId: { in: ids } },
    select: {
      id: true,
      accountId: true,
      amount: true,
      reconciledAt: true,
      expenseId: true,
      account: { select: { name: true, last4: true } },
    },
  });
  const conciliado = egresos.find((e) => e.reconciledAt);
  if (conciliado) {
    const concepto =
      gastos.find((g) => g.id === conciliado.expenseId)?.concept ?? "uno de esos gastos";
    return {
      error: `La salida de dinero de "${concepto}" ya esta conciliada contra el estado de cuenta. Quitale la conciliacion desde la cuenta antes de ${
        uno ? "borrarlo" : "borrar la factura"
      }.`,
    };
  }

  const conceptoPorId = new Map(gastos.map((g) => [g.id, g.concept]));

  for (const egreso of egresos) {
    // El egreso se va con el gasto: dejarlo haria que la cuenta siguiera teniendo una salida
    // que ya no explica nada.
    await tx.accountMovement.delete({ where: { id: egreso.id } });
    await anotarEnCuenta(tx, {
      organizationId: ctx.organizationId,
      sucursalId: ctx.sucursalId,
      accountId: egreso.accountId,
      type: "MOVIMIENTO_BORRADO",
      message: `Se borro el gasto "${
        conceptoPorId.get(egreso.expenseId ?? "") ?? "sin concepto"
      }" y con el su salida de ${formatMoney(Number(egreso.amount))} desde ${etiquetaDeCuenta({
        nombre: egreso.account.name,
        ultimos4: egreso.account.last4,
      })}.`,
      createdByUserId: ctx.userId,
    });
  }

  const { count } = await tx.expense.deleteMany({ where: { id: { in: ids } } });
  return { borrados: count };
}
