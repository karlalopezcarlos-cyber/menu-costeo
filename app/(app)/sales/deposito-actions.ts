"use server";

import { revalidatePath } from "next/cache";
import Decimal from "decimal.js";
import { prisma } from "@/lib/prisma";
import { requireCuentas } from "@/lib/cuentas/acceso";
import { anotarEnCuenta } from "@/lib/cuentas/bitacora";
import { cuentasVisibles, etiquetaDeCuenta } from "@/lib/cuentas/cuentas";
import {
  fechaDeDia,
  problemaDeDeposito,
  ventaDelDia,
  type RenglonDeposito,
} from "@/lib/cuentas/deposito";
import { formatMoney } from "@/lib/format";
import { sinIva } from "@/lib/taxes";

/**
 * Mandar la venta de un dia a las cuentas.
 *
 * Esta accion vive en Ventas porque es ahi donde se usa, pero escribe en Cuentas: por eso
 * revisa el panel de Cuentas por su cuenta y no se confia del middleware, que solo mira la
 * ruta. Quien no tiene Cuentas puede ver la venta del dia y no puede mover su dinero.
 */

export type DepositoState = { error?: string; ok?: string };

type RenglonCrudo = { accountId?: unknown; monto?: unknown };

function leerRenglones(crudo: string): RenglonDeposito[] {
  let datos: unknown;
  try {
    datos = JSON.parse(crudo || "[]");
  } catch {
    return [];
  }
  if (!Array.isArray(datos)) return [];
  return datos
    .map((fila: RenglonCrudo) => ({
      accountId: String(fila?.accountId ?? "").trim(),
      monto: String(fila?.monto ?? "").trim() || "0",
    }))
    .filter((fila) => fila.accountId && Number(fila.monto) > 0);
}

export async function depositarVentaDelDia(
  _prev: DepositoState | undefined,
  formData: FormData,
): Promise<DepositoState> {
  try {
    const user = await requireCuentas();

    const dateKey = String(formData.get("dateKey") ?? "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return { error: "Fecha invalida." };

    const renglones = leerRenglones(String(formData.get("renglones") ?? ""));
    const comisionCruda = String(formData.get("comision") ?? "").trim() || "0";
    const comision = new Decimal(Number(comisionCruda) || 0);
    const comisionCategoriaId = String(formData.get("comisionCategoriaId") ?? "").trim() || null;

    // La venta se vuelve a leer aqui y no se toma de la pantalla: entre que se abrio la
    // ventana y se le dio guardar pudo entrar otra venta de ese dia, y depositar contra un
    // total viejo dejaria el dia cuadrado contra un numero que ya no existe.
    const venta = await ventaDelDia(user.organizationId, user.sucursalId, dateKey);
    const problema = problemaDeDeposito(renglones, comision, venta);
    if (problema) return { error: problema };

    if (comision.gt(0) && !comisionCategoriaId) {
      return { error: "Elige en que tipo de gasto entra la comision: si no, ese dinero se pierde del Estado de Resultados." };
    }

    const ids = renglones.map((r) => r.accountId);
    const cuentas = await prisma.account.findMany({
      where: { id: { in: ids }, isActive: true, ...cuentasVisibles(user.organizationId, user.sucursalId) },
      select: { id: true, name: true, last4: true },
    });
    if (cuentas.length !== ids.length) {
      return { error: "Alguna de las cuentas no existe, esta archivada o no es de esta sucursal." };
    }

    let categoria: { id: string; name: string; ivaRate: Decimal } | null = null;
    if (comisionCategoriaId) {
      const encontrada = await prisma.expenseCategory.findFirst({
        where: { id: comisionCategoriaId, organizationId: user.organizationId },
        select: { id: true, name: true, ivaRate: true },
      });
      if (!encontrada) return { error: "Ese tipo de gasto no existe." };
      categoria = { ...encontrada, ivaRate: new Decimal(encontrada.ivaRate.toString()) };
    }

    const fecha = fechaDeDia(dateKey);
    const diaLargo = fecha.toLocaleDateString("es-MX", {
      timeZone: "UTC",
      weekday: "long",
      day: "numeric",
      month: "long",
    });
    const porCuenta = new Map(cuentas.map((c) => [c.id, c]));

    await prisma.$transaction(async (tx) => {
      // El unique de (organizacion, sucursal, fecha) es lo que de verdad impide depositar dos
      // veces el mismo dia: dos personas dandole guardar al mismo tiempo pasarian cualquier
      // revision hecha antes de escribir.
      const yaHay = await tx.saleDeposit.findUnique({
        where: {
          organizationId_sucursalId_date: {
            organizationId: user.organizationId,
            sucursalId: user.sucursalId,
            date: fecha,
          },
        },
        select: { id: true },
      });
      if (yaHay) throw new Error(`La venta del ${diaLargo} ya se habia mandado a las cuentas.`);

      let commissionExpenseId: string | null = null;
      if (categoria && comision.gt(0)) {
        const gasto = await tx.expense.create({
          data: {
            organizationId: user.organizationId,
            sucursalId: user.sucursalId,
            date: fecha,
            categoryId: categoria.id,
            concept: `Comision sobre la venta del ${diaLargo}`,
            // La comision que tecleo el usuario es lo que se quedo el banco, con IVA dentro.
            // El gasto guarda el monto sin impuesto, como todos, y su `ivaRate` lo reconstruye.
            amount: sinIva(comision, Number(categoria.ivaRate)),
            ivaRate: categoria.ivaRate,
            createdByUserId: user.id,
          },
          select: { id: true },
        });
        commissionExpenseId = gasto.id;
      }

      const deposito = await tx.saleDeposit.create({
        data: {
          organizationId: user.organizationId,
          sucursalId: user.sucursalId,
          date: fecha,
          saleTotal: new Decimal(venta),
          commission: comision,
          commissionExpenseId,
          createdByUserId: user.id,
        },
        select: { id: true },
      });

      await tx.accountMovement.createMany({
        data: renglones.map((r) => ({
          organizationId: user.organizationId,
          sucursalId: user.sucursalId,
          accountId: r.accountId,
          date: fecha,
          direction: "INGRESO" as const,
          amount: new Decimal(r.monto),
          origin: "VENTA" as const,
          concept: `Venta del ${diaLargo}`,
          saleDepositId: deposito.id,
          createdByUserId: user.id,
        })),
      });

      const reparto = renglones
        .map((r) => {
          const cuenta = porCuenta.get(r.accountId)!;
          return `${formatMoney(Number(r.monto))} a ${etiquetaDeCuenta({ nombre: cuenta.name, ultimos4: cuenta.last4 })}`;
        })
        .join(", ");
      const cola = comision.gt(0) ? `, con ${formatMoney(comision.toNumber())} de comision` : "";
      for (const r of renglones) {
        await anotarEnCuenta(tx, {
          organizationId: user.organizationId,
          sucursalId: user.sucursalId,
          accountId: r.accountId,
          type: "DEPOSITO_VENTA",
          message: `Mando la venta del ${diaLargo} (${formatMoney(venta)}): ${reparto}${cola}.`,
          createdByUserId: user.id,
        });
      }
    });

    revalidatePath("/sales");
    revalidatePath("/accounts");
    revalidatePath("/expenses");
    return { ok: `Venta del ${diaLargo} mandada a las cuentas.` };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo mandar la venta a las cuentas." };
  }
}

/**
 * Quita el deposito de un dia y con el vuelve a abrir la venta de ese dia.
 *
 * Se va completo: los ingresos de todas las cuentas y el gasto de la comision. Quitar la
 * mitad dejaria un dia medio depositado, que es peor que uno sin depositar porque parece
 * cuadrado.
 */
export async function borrarDeposito(formData: FormData): Promise<void> {
  const user = await requireCuentas();
  const dateKey = String(formData.get("dateKey") ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) throw new Error("Fecha invalida.");

  const fecha = fechaDeDia(dateKey);
  const deposito = await prisma.saleDeposit.findUnique({
    where: {
      organizationId_sucursalId_date: {
        organizationId: user.organizationId,
        sucursalId: user.sucursalId,
        date: fecha,
      },
    },
    select: {
      id: true,
      saleTotal: true,
      commissionExpenseId: true,
      movements: { select: { id: true, accountId: true, reconciledAt: true } },
    },
  });
  if (!deposito) throw new Error("Ese dia no tiene deposito.");

  if (deposito.movements.some((m) => m.reconciledAt)) {
    throw new Error(
      "Parte de este deposito ya esta conciliada contra el estado de cuenta. Quitale la conciliacion desde la cuenta antes de deshacerlo.",
    );
  }

  const diaLargo = fecha.toLocaleDateString("es-MX", {
    timeZone: "UTC",
    weekday: "long",
    day: "numeric",
    month: "long",
  });

  await prisma.$transaction(async (tx) => {
    await tx.accountMovement.deleteMany({ where: { saleDepositId: deposito.id } });
    await tx.saleDeposit.delete({ where: { id: deposito.id } });
    // El gasto de la comision se va hasta despues de soltar el deposito: la llave foranea
    // apunta del deposito al gasto, no al reves.
    if (deposito.commissionExpenseId) {
      await tx.expense.delete({ where: { id: deposito.commissionExpenseId } });
    }
    for (const cuenta of new Set(deposito.movements.map((m) => m.accountId))) {
      await anotarEnCuenta(tx, {
        organizationId: user.organizationId,
        sucursalId: user.sucursalId,
        accountId: cuenta,
        type: "DEPOSITO_BORRADO",
        message: `Deshizo el deposito de la venta del ${diaLargo} (${formatMoney(Number(deposito.saleTotal))}). Ese dia vuelve a quedar abierto para editarse.`,
        createdByUserId: user.id,
      });
    }
  });

  revalidatePath("/sales");
  revalidatePath("/accounts");
  revalidatePath("/expenses");
}
