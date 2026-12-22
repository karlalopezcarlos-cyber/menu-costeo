"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import Decimal from "decimal.js";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { exigirPeriodoAbierto } from "@/lib/cierres";
import { puedeVerCuentas } from "@/lib/cuentas/acceso";
import { anotarEnCuenta } from "@/lib/cuentas/bitacora";
import { cuentasVisibles, etiquetaDeCuenta } from "@/lib/cuentas/cuentas";
import { formatMoney } from "@/lib/format";
import { totalDeGasto } from "@/lib/gastos/desglose";
import { quitarGastosDeUnPapel } from "@/lib/gastos/borrar";

export type ExpenseState = { error?: string };

/** Un renglon de la captura: un concepto con su monto. Viaja en JSON, como en compras. */
type RenglonDeGasto = {
  productId: string;
  amount: string;
  ivaRate: string;
  /** Solo se usa cuando el concepto todavia no trae su tipo definido en el producto. */
  categoryId: string | null;
};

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
 * Registra uno o varios gastos de operacion capturados juntos.
 *
 * Un gasto no es una compra: no tiene unidad ni cantidad y no toca el almacen. La renta, la luz
 * y la nomina se capturaban antes inventando productos falsos que despues ensuciaban el
 * catalogo, el inventario y hasta los pedidos sugeridos.
 *
 * Son varios renglones y no uno porque un ticket de articulos de limpieza trae cloro, fabuloso
 * y fibras en el mismo papel: con un solo renglon habia que capturar tres veces la misma fecha,
 * el mismo proveedor y el mismo folio. Cada renglon se guarda como su propio gasto -cada uno
 * cae en su tipo y en su renglon del Estado de Resultados- y lo que comparten es el papel.
 */
export async function createExpense(
  _prevState: ExpenseState | undefined,
  formData: FormData,
): Promise<ExpenseState> {
  try {
    const user = await requireSucursalContext();

    const dateRaw = String(formData.get("date") ?? "").trim();
    const supplierId = String(formData.get("supplierId") ?? "").trim() || null;
    const invoiceFolio = String(formData.get("invoiceFolio") ?? "").trim() || null;
    const accountId = String(formData.get("accountId") ?? "").trim() || null;
    const comment = String(formData.get("comment") ?? "").trim() || null;

    if (!dateRaw) return { error: "Captura la fecha del gasto." };
    await exigirPeriodoAbierto(user.sucursalId, dateRaw, "El gasto");

    let renglones: RenglonDeGasto[];
    try {
      renglones = JSON.parse(String(formData.get("renglones") ?? "[]"));
    } catch {
      return { error: "No se entendieron los renglones del gasto." };
    }
    renglones = (Array.isArray(renglones) ? renglones : []).filter((r) => r?.productId);
    if (renglones.length === 0) return { error: "Elige al menos un concepto." };

    // El concepto no es texto libre: sale del catalogo, de una categoria marcada como gasto. Si
    // cada quien lo escribe a su manera, "LUZ", "Luz" y "CFE" terminan siendo tres cosas
    // distintas y ningun reporte las puede juntar.
    const productos = await prisma.product.findMany({
      where: {
        id: { in: [...new Set(renglones.map((r) => r.productId))] },
        organizationId: user.organizationId,
      },
      include: { category: { select: { isExpense: true } } },
    });
    const porId = new Map(productos.map((p) => [p.id, p]));

    // Los tipos que llegaron capturados (solo para conceptos que todavia no tienen el suyo).
    const tiposCapturados = [
      ...new Set(renglones.map((r) => r.categoryId).filter((id): id is string => Boolean(id))),
    ];
    const tipos = await prisma.expenseCategory.findMany({
      where: { organizationId: user.organizationId },
      select: { id: true, ivaRate: true },
    });
    const tipoPorId = new Map(tipos.map((t) => [t.id, t]));
    for (const id of tiposCapturados) {
      if (!tipoPorId.has(id)) return { error: "Tipo de gasto no encontrado." };
    }

    const preparados: Array<{
      product: (typeof productos)[number];
      amount: Decimal;
      categoryId: string | null;
      ivaRate: string;
    }> = [];

    for (const renglon of renglones) {
      const product = porId.get(renglon.productId);
      if (!product) return { error: "Ese concepto no existe en tu catalogo." };
      if (!product.category?.isExpense) {
        return {
          error: `"${product.name}" no esta en una categoria marcada como gasto. Marcala en Configuracion > Categorias o elige otro concepto.`,
        };
      }

      // Se redondea AQUI, no se deja a Postgres: la columna recortaria igual, pero en
      // silencio, y el gasto acabaria valiendo algo distinto de lo que se tecleo sin que nadie
      // se enterara. Seis decimales, los que cabe la columna: el monto sin IVA de un recibo de
      // $500 al 16% es 431.034482758..., y guardarlo al centavo hacia que el total volviera a
      // dar $499.99 contra un papel que dice $500.00.
      const amount = aDecimal(renglon.amount)?.toDecimalPlaces(6) ?? null;
      if (!amount || amount.lte(0)) {
        return { error: `El monto de "${product.name}" debe ser mayor a cero.` };
      }

      // El tipo lo manda el concepto cuando ya lo tiene definido: es un dato del catalogo, no de
      // esta captura. Solo cuando el concepto no lo trae se usa lo que se eligio en pantalla.
      const categoryId = product.expenseCategoryId ?? renglon.categoryId ?? null;

      // La tasa se congela en el gasto y no se vuelve a leer del tipo: corregir manana el IVA de
      // "Servicios" no puede cambiar lo que decia un recibo de hace seis meses. Lo tecleado gana
      // sobre lo que propone el tipo, igual que en compras: un recibo sin factura no trae IVA
      // acreditable aunque su tipo normalmente si.
      let ivaRate = categoryId ? (tipoPorId.get(categoryId)?.ivaRate.toString() ?? "0") : "0";
      const capturada = String(renglon.ivaRate ?? "").trim();
      if (capturada !== "") {
        const puntos = aDecimal(capturada);
        if (!puntos || puntos.lt(0) || puntos.gt(100)) {
          return { error: `El IVA de "${product.name}" debe ser un porcentaje entre 0 y 100.` };
        }
        ivaRate = puntos.toDecimalPlaces(2).toString();
      }

      preparados.push({ product, amount, categoryId, ivaRate });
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
      for (const renglon of preparados) {
        const gasto = await tx.expense.create({
          data: {
            organizationId: user.organizationId,
            sucursalId: user.sucursalId,
            date: fecha,
            categoryId: renglon.categoryId,
            supplierId,
            productId: renglon.product.id,
            // Se guarda el nombre tal como estaba hoy: renombrar el producto despues no debe
            // cambiar lo que dice un gasto de hace seis meses.
            concept: renglon.product.name,
            amount: renglon.amount.toString(),
            ivaRate: renglon.ivaRate,
            invoiceFolio,
            comment,
            createdByUserId: user.id,
          },
          select: { id: true },
        });

        if (!cuenta) continue;

        // De la cuenta sale el monto CON su IVA: el gasto guarda el subtotal porque es lo que
        // entra al Estado de Resultados, pero lo que se paga es lo que dice el recibo.
        const pagado = totalDeGasto(renglon.amount, renglon.ivaRate);

        // El egreso nace aqui y no se captura aparte: un gasto y su salida de dinero son el
        // mismo hecho, y capturarlos por separado garantiza que tarde o temprano no coincidan.
        // Va uno por renglon y no uno por el total: cada gasto se paga, se concilia y se borra
        // por su cuenta, y un egreso compartido no sabria a cual de los tres seguir.
        await tx.accountMovement.create({
          data: {
            organizationId: user.organizationId,
            sucursalId: user.sucursalId,
            accountId: cuenta.id,
            date: fecha,
            direction: "EGRESO",
            amount: pagado.toFixed(2),
            origin: "GASTO",
            concept: renglon.product.name,
            expenseId: gasto.id,
            createdByUserId: user.id,
          },
        });
        await anotarEnCuenta(tx, {
          organizationId: user.organizationId,
          sucursalId: user.sucursalId,
          accountId: cuenta.id,
          type: "MOVIMIENTO_CREADO",
          message: `Pago el gasto "${renglon.product.name}" por ${formatMoney(pagado)} desde ${etiquetaDeCuenta({ nombre: cuenta.name, ultimos4: cuenta.last4 })}.`,
          createdByUserId: user.id,
        });
      }
    });
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo guardar el gasto." };
  }

  revalidatePath("/expenses");
  revalidatePath("/dashboard");
  revalidatePath("/accounts");
  redirect("/expenses");
}

/**
 * Borra de un jalon todos los gastos de un mismo papel, desde la vista Por factura.
 *
 * El trabajo vive en quitarGastosDeUnPapel, que recibe la transaccion: asi todo se borra junto
 * o no se borra nada, y la logica se puede probar contra la base y revertirla.
 *
 * Devuelve el motivo en vez de reventar: quien borra necesita leer por que no se pudo, no ver
 * una pantalla de error.
 */
export async function deleteExpenseGroup(expenseIds: string[]): Promise<{ error?: string }> {
  const user = await requireSucursalContext();

  const resultado = await prisma.$transaction((tx) =>
    quitarGastosDeUnPapel(
      tx,
      { organizationId: user.organizationId, sucursalId: user.sucursalId, userId: user.id },
      expenseIds,
    ),
  );
  if (resultado.error) return { error: resultado.error };

  revalidatePath("/expenses");
  revalidatePath("/dashboard");
  revalidatePath("/accounts");
  return {};
}

/**
 * Borra un solo gasto, desde la lista por concepto.
 *
 * Usa la misma funcion que el borrado de la factura completa: las dos razones por las que un
 * gasto no se puede quitar viven en un solo lugar, y asi no se arregla una y se olvida la otra.
 * Aqui si revienta en vez de devolver el motivo, porque es el contrato que ya esperaba la
 * tabla de la lista.
 */
export async function deleteExpense(expenseId: string) {
  const user = await requireSucursalContext();

  const resultado = await prisma.$transaction((tx) =>
    quitarGastosDeUnPapel(
      tx,
      { organizationId: user.organizationId, sucursalId: user.sucursalId, userId: user.id },
      [expenseId],
    ),
  );
  if (resultado.error) throw new Error(resultado.error);

  revalidatePath("/expenses");
  revalidatePath("/dashboard");
  revalidatePath("/accounts");
}
