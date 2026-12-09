"use server";

import { revalidatePath } from "next/cache";
import Decimal from "decimal.js";
import { prisma } from "@/lib/prisma";
import { requireCuentas } from "@/lib/cuentas/acceso";
import { anotarEnCuenta } from "@/lib/cuentas/bitacora";
import { cuentasVisibles } from "@/lib/cuentas/cuentas";
import { fechaDeDia } from "@/lib/cuentas/deposito";
import { formatMoney } from "@/lib/format";

/**
 * El arqueo: cuanto dinero habia DE VERDAD en una cuenta el dia del corte.
 *
 * Es el unico dato del flujo de efectivo que Fondo no puede deducir. Todo lo demas sale de los
 * movimientos; esto sale de contar los billetes o de abrir el estado de cuenta. Por eso se
 * captura, y por eso se guarda: el cierre de noviembre se vuelve a mirar en enero.
 *
 * Se pide el panel de Cuentas y no el de Flujo. Quien captura un arqueo esta afirmando cuanto
 * dinero hay, y de esa afirmacion sale la diferencia que acusa un faltante: es una llave de
 * Cuentas aunque se teclee en otra pantalla.
 */

export type ArqueoState = { ok?: string; error?: string };

export async function guardarArqueo(
  _prev: ArqueoState | undefined,
  formData: FormData,
): Promise<ArqueoState> {
  try {
    const user = await requireCuentas();

    const accountId = String(formData.get("accountId") ?? "").trim();
    const fecha = String(formData.get("fecha") ?? "").trim();
    const crudo = String(formData.get("amount") ?? "").trim();
    // La vuelta a la misma pantalla con los mismos filtros. Sin esto, guardar un arqueo te
    // regresaria al periodo por omision y perderias de vista lo que estabas cuadrando.
    const volverA = String(formData.get("volverA") ?? "").trim();

    if (!accountId) return { error: "Falta la cuenta." };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return { error: "La fecha de corte no es valida." };

    const cuenta = await prisma.account.findFirst({
      where: { id: accountId, ...cuentasVisibles(user.organizationId, user.sucursalId) },
      select: { id: true, name: true, last4: true, kind: true },
    });
    if (!cuenta) return { error: "Esa cuenta no existe o no es de esta sucursal." };

    const comoSeLlama = cuenta.kind === "EFECTIVO" ? "arqueo de caja" : "saldo en banco";
    const date = fechaDeDia(fecha);

    // Vaciar el campo borra el arqueo. Es la unica forma de deshacer un numero mal tecleado:
    // dejarlo en cero no serviria, porque cero es una respuesta valida (la caja quedo vacia).
    if (crudo === "") {
      const borrados = await prisma.arqueoDeCuenta.deleteMany({ where: { accountId, date } });
      if (borrados.count > 0) {
        await anotarEnCuenta(prisma, {
          organizationId: user.organizationId,
          sucursalId: user.sucursalId,
          accountId,
          type: "CUENTA_EDITADA",
          message: `Quito el ${comoSeLlama} del ${fecha}.`,
          createdByUserId: user.id,
        });
      }
      if (volverA) revalidatePath(volverA);
      revalidatePath("/flujo");
      return { ok: `Se quito el ${comoSeLlama} del ${fecha}.` };
    }

    let monto: Decimal;
    try {
      monto = new Decimal(crudo.replace(/[,$\s]/g, ""));
    } catch {
      return { error: "El monto tiene que ser un numero." };
    }
    if (!monto.isFinite()) return { error: "El monto tiene que ser un numero." };
    if (monto.isNegative()) return { error: "El monto no puede ser negativo." };

    const anterior = await prisma.arqueoDeCuenta.findUnique({
      where: { accountId_date: { accountId, date } },
      select: { amount: true },
    });

    await prisma.arqueoDeCuenta.upsert({
      where: { accountId_date: { accountId, date } },
      create: {
        organizationId: user.organizationId,
        sucursalId: user.sucursalId,
        accountId,
        date,
        amount: monto.toFixed(2),
        createdByUserId: user.id,
      },
      update: { amount: monto.toFixed(2), createdByUserId: user.id },
    });

    await anotarEnCuenta(prisma, {
      organizationId: user.organizationId,
      sucursalId: user.sucursalId,
      accountId,
      type: "CUENTA_EDITADA",
      message: anterior
        ? `Corrigio el ${comoSeLlama} del ${fecha}: de ${formatMoney(Number(anterior.amount))} a ${formatMoney(monto.toNumber())}.`
        : `Capturo el ${comoSeLlama} del ${fecha}: ${formatMoney(monto.toNumber())}.`,
      createdByUserId: user.id,
    });

    if (volverA) revalidatePath(volverA);
    revalidatePath("/flujo");
    revalidatePath(`/accounts/${accountId}`);
    return { ok: `${formatMoney(monto.toNumber())} guardados.` };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo guardar el arqueo." };
  }
}
