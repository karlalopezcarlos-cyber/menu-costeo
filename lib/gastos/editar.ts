import Decimal from "decimal.js";
import type { Prisma } from "@/generated/prisma/client";
import { revisarPeriodoAbierto } from "@/lib/cierres";
import { anotarEnCuenta } from "@/lib/cuentas/bitacora";
import { etiquetaDeCuenta } from "@/lib/cuentas/cuentas";
import { formatMoney } from "@/lib/format";
// Generico aunque viva en compras: arma el "Fecha: 10/12 → 11/12" de la bitacora. Se reusa en
// vez de copiarse para que los dos historiales se lean igual.
import { describirCambios } from "@/lib/purchases/bitacora";
import { totalDeGasto } from "./desglose";
import { cargarPapelDeGasto } from "./papel";

/**
 * Corregir un gasto ya capturado.
 *
 * Hasta ahora un gasto solo se podia crear y borrar: un importe mal tecleado se arreglaba
 * borrando el renglon y capturandolo de nuevo, lo que ademas tiraba la salida de dinero y la
 * volvia a crear con otra hora y otro autor.
 *
 * Las dos funciones reciben la transaccion en vez de abrirla, igual que quitarGastosDeUnPapel:
 * el gasto y su egreso tienen que moverse juntos o no moverse --un gasto corregido a $450 con
 * su salida todavia en $500 descuadra la cuenta y no se nota hasta la conciliacion-- y que la
 * transaccion venga de fuera permite probar esto contra la base de verdad y revertirlo.
 *
 * Devuelven el motivo en vez de aventarlo: "ese periodo ya esta cerrado" tiene que llegarle
 * completo a quien edita, y en produccion Next borra el mensaje de un error lanzado desde un
 * server action.
 */

export type ContextoDeEdicion = {
  organizationId: string;
  sucursalId: string;
  userId: string;
};

export type ResultadoDeEdicion = { error?: string; sinCambios?: boolean };

function dia(fecha: Date): string {
  return fecha.toLocaleDateString("es-MX", { timeZone: "UTC" });
}

/**
 * Fecha, proveedor y folio: los datos del documento, que aplican a todos sus conceptos.
 *
 * La fecha arrastra al egreso: nace con la del gasto, y dejarlo en el dia viejo cuadra el
 * total de la cuenta pero no su estado de cuenta.
 */
export async function corregirDatosDelPapel(
  tx: Prisma.TransactionClient,
  ctx: ContextoDeEdicion,
  datos: {
    expenseId: string;
    date: Date;
    supplierId: string | null;
    invoiceFolio: string | null;
  },
): Promise<ResultadoDeEdicion> {
  const papel = await cargarPapelDeGasto(ctx.sucursalId, datos.expenseId, tx);
  if (!papel) return { error: "Ese gasto ya no existe o no es de esta sucursal." };
  if (papel.bloqueo) return { error: papel.bloqueo };

  if (Number.isNaN(datos.date.getTime())) return { error: "Esa fecha no se entiende." };

  // Las DOS fechas: sacar un gasto de un periodo cerrado lo cambia igual que meterlo.
  const cerrado = await revisarPeriodoAbierto(
    ctx.sucursalId,
    [papel.date, datos.date],
    "Este gasto",
    tx,
  );
  if (cerrado) return { error: cerrado };

  let supplierName: string | null = null;
  if (datos.supplierId) {
    const proveedor = await tx.supplier.findFirst({
      where: { id: datos.supplierId, organizationId: ctx.organizationId },
      select: { name: true },
    });
    if (!proveedor) return { error: "Proveedor no encontrado." };
    supplierName = proveedor.name;
  }

  const cambios = describirCambios([
    { campo: "Fecha", antes: dia(papel.date), despues: dia(datos.date) },
    {
      campo: "Proveedor",
      antes: papel.supplierName ?? "sin proveedor",
      despues: supplierName ?? "sin proveedor",
    },
    { campo: "Folio", antes: papel.invoiceFolio ?? "", despues: datos.invoiceFolio ?? "" },
  ]);
  // Guardar sin haber cambiado nada no tiene por que escribir ni dejar rastro en la bitacora.
  if (!cambios) return { sinCambios: true };

  const ids = papel.conceptos.map((c) => c.id);
  await tx.expense.updateMany({
    where: { id: { in: ids }, sucursalId: ctx.sucursalId },
    data: {
      date: datos.date,
      supplierId: datos.supplierId,
      invoiceFolio: datos.invoiceFolio,
    },
  });

  if (papel.date.getTime() === datos.date.getTime()) return {};

  const egresos = await tx.accountMovement.findMany({
    where: { expenseId: { in: ids } },
    select: { id: true, accountId: true, account: { select: { name: true, last4: true } } },
  });
  for (const egreso of egresos) {
    await tx.accountMovement.update({ where: { id: egreso.id }, data: { date: datos.date } });
    await anotarEnCuenta(tx, {
      organizationId: ctx.organizationId,
      sucursalId: ctx.sucursalId,
      accountId: egreso.accountId,
      type: "MOVIMIENTO_EDITADO",
      message: `Movio al ${dia(datos.date)} la salida del gasto "${papel.label}" en ${etiquetaDeCuenta(
        { nombre: egreso.account.name, ultimos4: egreso.account.last4 },
      )}, porque se corrigio la fecha del gasto.`,
      createdByUserId: ctx.userId,
    });
  }

  return {};
}

/**
 * Un concepto del papel: que se pago, de que tipo, cuanto y con cuanto IVA.
 *
 * El concepto sale del catalogo y no es texto libre, igual que al capturar: si cada quien lo
 * escribe a su manera, "LUZ", "Luz" y "CFE" terminan siendo tres cosas que ningun reporte
 * junta. Los gastos viejos que no traen concepto del catalogo si se pueden corregir sin
 * elegir uno: se capturaron antes de que existiera esa regla y lo que se viene a arreglar es
 * el importe.
 */
export async function corregirConceptoDeGasto(
  tx: Prisma.TransactionClient,
  ctx: ContextoDeEdicion,
  datos: {
    expenseId: string;
    productId: string | null;
    /** Solo se usa cuando el concepto no trae su tipo definido en el catalogo. */
    categoryId: string | null;
    amount: Decimal;
    ivaRate: Decimal;
    comment: string | null;
  },
): Promise<ResultadoDeEdicion> {
  const papel = await cargarPapelDeGasto(ctx.sucursalId, datos.expenseId, tx);
  if (!papel) return { error: "Ese gasto ya no existe o no es de esta sucursal." };
  if (papel.bloqueo) return { error: papel.bloqueo };
  const antes = papel.conceptos.find((c) => c.id === datos.expenseId);
  if (!antes) return { error: "Ese concepto ya no existe. Recarga la pantalla." };

  const cerrado = await revisarPeriodoAbierto(ctx.sucursalId, papel.date, "Este gasto", tx);
  if (cerrado) return { error: cerrado };

  // Al que ya trae concepto del catalogo no se le puede quitar: de ahi sale el nombre que lee
  // el Estado de Resultados.
  if (!datos.productId && antes.productId !== null) return { error: "Elige el concepto." };

  const product = datos.productId
    ? await tx.product.findFirst({
        where: { id: datos.productId, organizationId: ctx.organizationId },
        select: {
          id: true,
          name: true,
          expenseCategoryId: true,
          category: { select: { isExpense: true } },
        },
      })
    : null;
  if (datos.productId && !product) return { error: "Ese concepto no existe en tu catalogo." };
  if (product && !product.category?.isExpense) {
    return {
      error: `"${product.name}" no esta en una categoria marcada como gasto. Marcala en Configuracion > Categorias o elige otro concepto.`,
    };
  }

  // Se guarda el nombre de hoy, igual que al capturar: renombrar el producto manana no debe
  // cambiar lo que dice un gasto de hace seis meses.
  const concept = product?.name ?? antes.concept;

  // El tipo lo manda el concepto cuando ya lo trae definido: es un dato del catalogo, no de
  // esta pantalla. Solo cuando no lo trae se respeta lo que se eligio aqui.
  const categoryId = product?.expenseCategoryId ?? datos.categoryId;
  if (categoryId) {
    const tipo = await tx.expenseCategory.findFirst({
      where: { id: categoryId, organizationId: ctx.organizationId },
      select: { id: true },
    });
    if (!tipo) return { error: "Tipo de gasto no encontrado." };
  }

  // Seis decimales, los que cabe la columna: el monto sin IVA de un recibo de $500 al 16% es
  // 431.034482758..., y guardarlo al centavo hacia que el total volviera a dar $499.99.
  const amount = datos.amount.toDecimalPlaces(6);
  if (!amount.isFinite() || amount.lte(0)) return { error: "El monto debe ser mayor a cero." };
  if (!datos.ivaRate.isFinite() || datos.ivaRate.lt(0) || datos.ivaRate.gt(100)) {
    return { error: "El IVA debe ser un porcentaje entre 0 y 100." };
  }
  const ivaRate = datos.ivaRate.toDecimalPlaces(2).toString();

  const cambios = describirCambios([
    { campo: "Concepto", antes: antes.concept, despues: concept },
    {
      campo: "Monto",
      antes: formatMoney(Number(antes.amount)),
      despues: formatMoney(amount.toNumber()),
    },
    { campo: "IVA", antes: `${Number(antes.ivaRate)}%`, despues: `${Number(ivaRate)}%` },
  ]);

  await tx.expense.update({
    where: { id: datos.expenseId },
    data: {
      ...(product ? { productId: product.id } : {}),
      concept,
      categoryId,
      amount: amount.toString(),
      ivaRate,
      comment: datos.comment,
    },
  });

  const egreso = await tx.accountMovement.findFirst({
    where: { expenseId: datos.expenseId },
    select: {
      id: true,
      accountId: true,
      amount: true,
      account: { select: { name: true, last4: true } },
    },
  });
  if (!egreso) return {};

  // De la cuenta sale el monto CON su IVA: el gasto guarda el subtotal porque es lo que entra
  // al Estado de Resultados, pero lo que se paga es lo que dice el recibo.
  const pagado = totalDeGasto(amount, ivaRate);
  const antesPagado = Number(egreso.amount);
  if (antesPagado === pagado && !cambios) return {};

  await tx.accountMovement.update({
    where: { id: egreso.id },
    data: { amount: pagado.toFixed(2), concept },
  });
  await anotarEnCuenta(tx, {
    organizationId: ctx.organizationId,
    sucursalId: ctx.sucursalId,
    accountId: egreso.accountId,
    type: "MOVIMIENTO_EDITADO",
    message:
      `Corrigio el gasto "${concept}" y su salida de ${etiquetaDeCuenta({
        nombre: egreso.account.name,
        ultimos4: egreso.account.last4,
      })} paso de ${formatMoney(antesPagado)} a ${formatMoney(pagado)}.` +
      (cambios ? ` ${cambios}` : ""),
    createdByUserId: ctx.userId,
  });

  return {};
}
