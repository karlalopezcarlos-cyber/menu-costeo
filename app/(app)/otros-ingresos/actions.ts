"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import Decimal from "decimal.js";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { exigirPeriodoAbierto, revisarPeriodoAbierto } from "@/lib/cierres";
import { puedeVerCuentas } from "@/lib/cuentas/acceso";
import { anotarEnCuenta } from "@/lib/cuentas/bitacora";
import { cuentasVisibles, etiquetaDeCuenta } from "@/lib/cuentas/cuentas";
import { formatMoney } from "@/lib/format";
import { conIva } from "@/lib/taxes";

export type OtroIngresoState = { error?: string };

/** Numero de un campo de texto, o null si lo que llego no es un numero. */
function aDecimal(crudo: unknown): Decimal | null {
  const texto = String(crudo ?? "").trim();
  if (!texto) return null;
  try {
    const n = new Decimal(texto);
    return n.isFinite() ? n : null;
  } catch {
    return null;
  }
}

/**
 * Registra un ingreso que no viene de vender de comer.
 *
 * La renta de un local, el aceite usado, un reembolso del seguro. Hasta hoy ese dinero solo se
 * podia meter como un movimiento a mano en la cuenta, donde explica el saldo pero no aparece en
 * ningun lado del Estado de Resultados: el negocio ganaba mas de lo que el reporte decia.
 *
 * Se captura SIN IVA, como una compra o un gasto, porque ese es el numero que entra al reporte.
 * Lo que entra a la cuenta es el monto con su impuesto.
 */
export async function createOtroIngreso(
  _prevState: OtroIngresoState | undefined,
  formData: FormData,
): Promise<OtroIngresoState> {
  try {
    const user = await requireSucursalContext();

    const dateRaw = String(formData.get("date") ?? "").trim();
    const concept = String(formData.get("concept") ?? "").trim();
    const costGroupId = String(formData.get("costGroupId") ?? "").trim() || null;
    const accountId = String(formData.get("accountId") ?? "").trim() || null;
    const invoiceFolio = String(formData.get("invoiceFolio") ?? "").trim() || null;
    const comment = String(formData.get("comment") ?? "").trim() || null;

    if (!dateRaw) return { error: "Captura la fecha del ingreso." };
    await exigirPeriodoAbierto(user.sucursalId, dateRaw, "El ingreso");
    if (!concept) return { error: "Escribe que fue este ingreso." };

    const amount = aDecimal(formData.get("amount"));
    if (!amount || amount.lte(0)) return { error: "El monto debe ser mayor a cero." };

    let ivaRate = new Decimal(0);
    const tasaCruda = String(formData.get("ivaRate") ?? "").trim();
    if (tasaCruda !== "") {
      const puntos = aDecimal(tasaCruda);
      if (!puntos || puntos.lt(0) || puntos.gt(100)) {
        return { error: "El IVA debe ser un porcentaje entre 0 y 100." };
      }
      ivaRate = puntos;
    }

    // El grupo decide en que columna del reporte cae, igual que la categoria de una receta
    // decide en cual cae una venta. Se valida contra la organizacion: viaja desde el navegador.
    if (costGroupId) {
      const grupo = await prisma.costGroup.findFirst({
        where: { id: costGroupId, organizationId: user.organizationId },
        select: { id: true },
      });
      if (!grupo) return { error: "Ese grupo no existe." };
    }

    // La cuenta es opcional: un ingreso puede registrarse antes de que el dinero caiga.
    let cuenta: { id: string; name: string; last4: string | null } | null = null;
    if (accountId) {
      if (!puedeVerCuentas(user)) {
        return { error: "Tu usuario no puede mover dinero de las cuentas." };
      }
      cuenta = await prisma.account.findFirst({
        where: {
          id: accountId,
          isActive: true,
          ...cuentasVisibles(user.organizationId, user.sucursalId),
        },
        select: { id: true, name: true, last4: true },
      });
      if (!cuenta) {
        return { error: "Esa cuenta no existe, esta archivada o no es de esta sucursal." };
      }
    }

    const fecha = new Date(`${dateRaw}T00:00:00.000Z`);
    // A la cuenta entra el monto CON su IVA: el reporte se queda con el neto, pero al banco
    // llega lo que de verdad te pagaron.
    const depositado = conIva(amount, ivaRate);

    await prisma.$transaction(async (tx) => {
      const ingreso = await tx.otroIngreso.create({
        data: {
          organizationId: user.organizationId,
          sucursalId: user.sucursalId,
          date: fecha,
          concept,
          costGroupId,
          // A seis decimales, los que cabe la columna: el monto sin IVA sale de dividir un
          // total y casi siempre es un numero largo.
          amount: amount.toDecimalPlaces(6).toString(),
          ivaRate: ivaRate.toString(),
          invoiceFolio,
          comment,
          createdByUserId: user.id,
        },
        select: { id: true },
      });

      if (!cuenta) return;

      // El movimiento nace aqui y no se captura aparte: el ingreso y la entrada de dinero son
      // el mismo hecho, y capturarlos por separado garantiza que un dia no coincidan.
      await tx.accountMovement.create({
        data: {
          organizationId: user.organizationId,
          sucursalId: user.sucursalId,
          accountId: cuenta.id,
          date: fecha,
          direction: "INGRESO",
          amount: depositado.toFixed(2),
          origin: "OTRO_INGRESO",
          concept,
          otroIngresoId: ingreso.id,
          createdByUserId: user.id,
        },
      });
      await anotarEnCuenta(tx, {
        organizationId: user.organizationId,
        sucursalId: user.sucursalId,
        accountId: cuenta.id,
        type: "MOVIMIENTO_CREADO",
        message: `Entro "${concept}" por ${formatMoney(depositado)} a ${etiquetaDeCuenta({
          nombre: cuenta.name,
          ultimos4: cuenta.last4,
        })}.`,
        createdByUserId: user.id,
      });
    });
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo guardar el ingreso." };
  }

  revalidatePath("/otros-ingresos");
  revalidatePath("/dashboard");
  revalidatePath("/accounts");
  redirect("/otros-ingresos");
}

/**
 * Borra un ingreso manual y, con el, la entrada de dinero que nacio con el.
 *
 * Devuelve el error en vez de tronar: el caso que importa -el movimiento ya conciliado- se tiene
 * que poder leer en la pantalla, y en produccion Next se come el mensaje de un server action que
 * lanza.
 */
export async function deleteOtroIngreso(id: string): Promise<OtroIngresoState> {
  const user = await requireSucursalContext();

  const ingreso = await prisma.otroIngreso.findFirst({
    where: { id, sucursalId: user.sucursalId },
    select: { id: true, concept: true, date: true },
  });
  if (!ingreso) return { error: "Ese ingreso ya no existe." };

  const cerrado = await revisarPeriodoAbierto(user.sucursalId, ingreso.date, "Ese ingreso");
  if (cerrado) return { error: cerrado };

  const movimiento = await prisma.accountMovement.findUnique({
    where: { otroIngresoId: ingreso.id },
    select: {
      id: true,
      accountId: true,
      amount: true,
      reconciledAt: true,
      account: { select: { name: true, last4: true } },
    },
  });
  // Un movimiento conciliado ya se comparo contra el estado de cuenta: borrarlo por la puerta
  // de atras dejaria el saldo conciliado diciendo una cosa y el banco otra.
  if (movimiento?.reconciledAt) {
    return {
      error:
        "La entrada de dinero de este ingreso ya esta conciliada contra el estado de cuenta. Quitale la conciliacion desde la cuenta antes de borrarlo.",
    };
  }

  await prisma.$transaction(async (tx) => {
    if (movimiento) {
      await tx.accountMovement.delete({ where: { id: movimiento.id } });
      await anotarEnCuenta(tx, {
        organizationId: user.organizationId,
        sucursalId: user.sucursalId,
        accountId: movimiento.accountId,
        type: "MOVIMIENTO_BORRADO",
        message: `Se borro el ingreso "${ingreso.concept}" y con el su entrada de ${formatMoney(
          Number(movimiento.amount),
        )} a ${etiquetaDeCuenta({
          nombre: movimiento.account.name,
          ultimos4: movimiento.account.last4,
        })}.`,
        createdByUserId: user.id,
      });
    }
    await tx.otroIngreso.delete({ where: { id: ingreso.id } });
  });

  revalidatePath("/otros-ingresos");
  revalidatePath("/dashboard");
  revalidatePath("/accounts");
  return {};
}
