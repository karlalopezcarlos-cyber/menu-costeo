"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import Decimal from "decimal.js";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { puedeVerCuentas } from "@/lib/cuentas/acceso";
import { anotarEnCuenta } from "@/lib/cuentas/bitacora";
import { cuentasVisibles, etiquetaDeCuenta } from "@/lib/cuentas/cuentas";
import { formatMoney } from "@/lib/format";

export type ExpenseState = { error?: string };

/**
 * Registra un gasto de operacion.
 *
 * Un gasto no es una compra: no tiene producto, ni unidad, ni cantidad, y no toca el almacen.
 * La renta, la luz y la nomina se capturaban antes inventando productos falsos que despues
 * ensuciaban el catalogo, el inventario y hasta los pedidos sugeridos.
 */
export async function createExpense(
  _prevState: ExpenseState | undefined,
  formData: FormData,
): Promise<ExpenseState> {
  try {
    const user = await requireSucursalContext();

    const dateRaw = String(formData.get("date") ?? "").trim();
    const productId = String(formData.get("productId") ?? "").trim();
    const categoryCapturado = String(formData.get("categoryId") ?? "").trim() || null;
    const supplierId = String(formData.get("supplierId") ?? "").trim() || null;
    const invoiceFolio = String(formData.get("invoiceFolio") ?? "").trim() || null;
    const accountId = String(formData.get("accountId") ?? "").trim() || null;
    const comment = String(formData.get("comment") ?? "").trim() || null;

    if (!dateRaw) return { error: "Captura la fecha del gasto." };
    if (!productId) return { error: "Elige que se pago." };

    // El concepto no es texto libre: sale del catalogo, de una categoria marcada como gasto. Si
    // cada quien lo escribe a su manera, "LUZ", "Luz" y "CFE" terminan siendo tres cosas
    // distintas y ningun reporte las puede juntar.
    const product = await prisma.product.findFirst({
      where: { id: productId, organizationId: user.organizationId },
      include: { category: { select: { isExpense: true } } },
    });
    if (!product) return { error: "Ese concepto no existe en tu catalogo." };
    if (!product.category?.isExpense) {
      return {
        error: `"${product.name}" no esta en una categoria marcada como gasto. Marcala en Configuracion > Categorias o elige otro concepto.`,
      };
    }

    // El tipo lo manda el concepto cuando ya lo tiene definido: es un dato del catalogo, no de
    // esta captura, y asi no depende de lo que venga en el formulario. Solo cuando el concepto
    // no lo trae se usa lo que se eligio en pantalla.
    const categoryId = product.expenseCategoryId ?? categoryCapturado;

    const amount = new Decimal(String(formData.get("amount") ?? "0") || "0");
    if (amount.lte(0)) return { error: "El monto debe ser mayor a cero." };

    // La tasa se congela en el gasto y no se vuelve a leer del tipo: corregir manana el IVA de
    // "Servicios" no puede cambiar lo que decia un recibo de hace seis meses. Un gasto sin tipo
    // y sin tasa tecleada se queda en 0 y se lee como si no trajera IVA, que es lo unico que se
    // puede afirmar de el.
    let ivaRate = "0";
    if (categoryId) {
      const category = await prisma.expenseCategory.findFirst({
        where: { id: categoryId, organizationId: user.organizationId },
      });
      if (!category) return { error: "Tipo de gasto no encontrado." };
      ivaRate = category.ivaRate.toString();
    }

    // Lo que se tecleo gana sobre lo que propone el tipo, igual que en compras: la tasa es del
    // papel que se esta capturando, no de la categoria. Un recibo sin factura no trae IVA
    // acreditable aunque su tipo normalmente si.
    const ivaCapturado = String(formData.get("ivaRate") ?? "").trim();
    if (ivaCapturado !== "") {
      const puntos = Number(ivaCapturado);
      if (!Number.isFinite(puntos) || puntos < 0 || puntos > 100) {
        return { error: "El IVA debe ser un porcentaje entre 0 y 100." };
      }
      ivaRate = new Decimal(ivaCapturado).toString();
    }
    if (supplierId) {
      const supplier = await prisma.supplier.findFirst({
        where: { id: supplierId, organizationId: user.organizationId },
      });
      if (!supplier) return { error: "Proveedor no encontrado." };
    }

    // La cuenta con que se pago es opcional: un gasto puede capturarse hoy y pagarse manana,
    // y obligar la cuenta volveria imposible registrar lo que todavia se debe.
    let cuenta: { id: string; name: string; last4: string | null } | null = null;
    if (accountId) {
      if (!puedeVerCuentas(user)) {
        return { error: "Tu usuario no puede mover dinero de las cuentas." };
      }
      cuenta = await prisma.account.findFirst({
        where: { id: accountId, isActive: true, ...cuentasVisibles(user.organizationId, user.sucursalId) },
        select: { id: true, name: true, last4: true },
      });
      if (!cuenta) return { error: "Esa cuenta no existe, esta archivada o no es de esta sucursal." };
    }

    const fecha = new Date(`${dateRaw}T00:00:00.000Z`);
    await prisma.$transaction(async (tx) => {
      const gasto = await tx.expense.create({
        data: {
          organizationId: user.organizationId,
          sucursalId: user.sucursalId,
          date: fecha,
          categoryId,
          supplierId,
          productId: product.id,
          // Se guarda el nombre tal como estaba hoy: renombrar el producto despues no debe
          // cambiar lo que dice un gasto de hace seis meses.
          concept: product.name,
          amount: amount.toString(),
          ivaRate,
          invoiceFolio,
          comment,
          createdByUserId: user.id,
        },
        select: { id: true },
      });

      if (!cuenta) return;

      // El egreso nace aqui y no se captura aparte: un gasto y su salida de dinero son el
      // mismo hecho, y capturarlos por separado garantiza que tarde o temprano no coincidan.
      await tx.accountMovement.create({
        data: {
          organizationId: user.organizationId,
          sucursalId: user.sucursalId,
          accountId: cuenta.id,
          date: fecha,
          direction: "EGRESO",
          amount: amount.toString(),
          origin: "GASTO",
          concept: product.name,
          expenseId: gasto.id,
          createdByUserId: user.id,
        },
      });
      await anotarEnCuenta(tx, {
        organizationId: user.organizationId,
        sucursalId: user.sucursalId,
        accountId: cuenta.id,
        type: "MOVIMIENTO_CREADO",
        message: `Pago el gasto "${product.name}" por ${formatMoney(amount.toNumber())} desde ${etiquetaDeCuenta({ nombre: cuenta.name, ultimos4: cuenta.last4 })}.`,
        createdByUserId: user.id,
      });
    });
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo guardar el gasto." };
  }

  revalidatePath("/expenses");
  revalidatePath("/dashboard");
  revalidatePath("/accounts");
  redirect("/expenses");
}

export async function deleteExpense(expenseId: string) {
  const user = await requireSucursalContext();

  const gasto = await prisma.expense.findFirst({
    where: { id: expenseId, sucursalId: user.sucursalId },
  });
  if (!gasto) throw new Error("Gasto no encontrado.");

  // Si fue la comision de un deposito de venta, su gasto no se toca por separado: se va con el
  // deposito. Quitarlo aqui dejaria el deposito apuntando a un gasto que ya no existe.
  const esComision = await prisma.saleDeposit.findFirst({
    where: { commissionExpenseId: gasto.id },
    select: { date: true },
  });
  if (esComision) {
    const dia = esComision.date.toLocaleDateString("es-MX", { timeZone: "UTC", day: "numeric", month: "long" });
    throw new Error(
      `Este gasto es la comision del deposito de la venta del ${dia}. Se quita deshaciendo ese deposito desde Ventas por dia.`,
    );
  }

  const egreso = await prisma.accountMovement.findUnique({
    where: { expenseId: gasto.id },
    select: { id: true, accountId: true, amount: true, reconciledAt: true, account: { select: { name: true, last4: true } } },
  });
  if (egreso?.reconciledAt) {
    throw new Error(
      "La salida de dinero de este gasto ya esta conciliada contra el estado de cuenta. Quitale la conciliacion desde la cuenta antes de borrarlo.",
    );
  }

  await prisma.$transaction(async (tx) => {
    // El egreso se va con el gasto: dejarlo haria que la cuenta siguiera teniendo una salida
    // que ya no explica nada.
    if (egreso) {
      await tx.accountMovement.delete({ where: { id: egreso.id } });
      await anotarEnCuenta(tx, {
        organizationId: user.organizationId,
        sucursalId: user.sucursalId,
        accountId: egreso.accountId,
        type: "MOVIMIENTO_BORRADO",
        message: `Se borro el gasto "${gasto.concept}" y con el su salida de ${formatMoney(Number(egreso.amount))} desde ${etiquetaDeCuenta({ nombre: egreso.account.name, ultimos4: egreso.account.last4 })}.`,
        createdByUserId: user.id,
      });
    }
    await tx.expense.delete({ where: { id: gasto.id } });
  });

  revalidatePath("/expenses");
  revalidatePath("/dashboard");
  revalidatePath("/accounts");
}
