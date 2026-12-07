"use server";

import { revalidatePath } from "next/cache";
import Decimal from "decimal.js";
import { prisma } from "@/lib/prisma";
import { requireCuentas } from "@/lib/cuentas/acceso";
import { anotarEnCuenta } from "@/lib/cuentas/bitacora";
import { cuentasVisibles } from "@/lib/cuentas/cuentas";

/**
 * El porcentaje que se queda la terminal de cada cobro.
 *
 * Se revisa el panel de Cuentas y no solo el de Configuracion: esto decide cuanto dinero entra
 * a una cuenta cada dia, asi que es una llave del modulo de Cuentas aunque se capture aqui.
 *
 * Cada cambio queda en la bitacora de la cuenta. No es burocracia: subir este numero cambia en
 * silencio lo que se le abona a esa cuenta en todos los depositos que sigan, y cuando dentro de
 * tres meses el saldo no cuadre contra el banco, lo primero que hay que poder contestar es
 * quien lo movio y cuando.
 */
async function cuentaPropia(accountId: string) {
  const user = await requireCuentas();
  const cuenta = await prisma.account.findFirst({
    where: { id: accountId, ...cuentasVisibles(user.organizationId, user.sucursalId) },
    select: {
      id: true,
      name: true,
      commissionRate: true,
      commissionCategory: { select: { id: true, name: true } },
    },
  });
  if (!cuenta) throw new Error("Esa cuenta no existe o no es de esta sucursal.");
  return { user, cuenta };
}

export async function setComisionDeTerminal(accountId: string, value: string): Promise<void> {
  const { user, cuenta } = await cuentaPropia(accountId);

  const crudo = String(value ?? "").trim();
  let pct = new Decimal(0);
  if (crudo !== "") {
    try {
      pct = new Decimal(crudo);
    } catch {
      throw new Error("La comision tiene que ser un numero.");
    }
  }
  if (!pct.isFinite() || pct.isNegative() || pct.gt(100)) {
    throw new Error("La comision tiene que ser un porcentaje entre 0 y 100.");
  }

  const antes = new Decimal(cuenta.commissionRate.toString());
  if (antes.equals(pct)) return;

  await prisma.account.update({
    where: { id: cuenta.id },
    data: { commissionRate: pct.toString() },
  });
  await anotarEnCuenta(prisma, {
    organizationId: user.organizationId,
    sucursalId: user.sucursalId,
    accountId: cuenta.id,
    type: "CUENTA_EDITADA",
    message: `Cambio la comision de la terminal de ${antes.toString()}% a ${pct.toString()}%.`,
    createdByUserId: user.id,
  });

  revalidatePath("/settings/comisiones");
  revalidatePath("/accounts");
  revalidatePath("/sales");
}

export async function setTipoDeGastoDeComision(accountId: string, value: string): Promise<void> {
  const { user, cuenta } = await cuentaPropia(accountId);

  const categoryId = String(value ?? "").trim() || null;
  let nombre = "sin asignar";
  if (categoryId) {
    const categoria = await prisma.expenseCategory.findFirst({
      where: { id: categoryId, organizationId: user.organizationId },
      select: { name: true },
    });
    if (!categoria) throw new Error("Ese tipo de gasto no existe.");
    nombre = categoria.name;
  }

  if ((cuenta.commissionCategory?.id ?? null) === categoryId) return;

  await prisma.account.update({
    where: { id: cuenta.id },
    data: { commissionCategoryId: categoryId },
  });
  await anotarEnCuenta(prisma, {
    organizationId: user.organizationId,
    sucursalId: user.sucursalId,
    accountId: cuenta.id,
    type: "CUENTA_EDITADA",
    message: `La comision de esta terminal pasa de "${
      cuenta.commissionCategory?.name ?? "sin asignar"
    }" a "${nombre}".`,
    createdByUserId: user.id,
  });

  revalidatePath("/settings/comisiones");
  revalidatePath("/sales");
}
