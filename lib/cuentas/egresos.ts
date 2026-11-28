import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";
import { formatMoney } from "@/lib/format";
import { anotarEnCuenta } from "./bitacora";
import { cuentasVisibles, etiquetaDeCuenta } from "./cuentas";
import { puedeVerCuentas } from "./acceso";

/**
 * La salida de dinero que acompana a un pago.
 *
 * Un pago a proveedor y su egreso son el mismo hecho: lo que se le dio al proveedor salio de
 * algun lado. Capturarlos por separado es garantizar que algun dia no coincidan, asi que el
 * egreso nace y muere con el pago, y aqui vive esa regla para que Pagos y Gastos la apliquen
 * igual en vez de cada uno a su manera.
 */

type Cliente = Prisma.TransactionClient | typeof prisma;
type Usuario = { id: string; organizationId: string; sucursalId: string; role: string; allowedPanels: string[] };

export type CuentaDePago = { id: string; name: string; last4: string | null };

/**
 * La cuenta con que se va a pagar, ya validada. Null cuando no se eligio ninguna, que es
 * valido: un pago puede registrarse sin decir de donde salio el dinero.
 */
export async function cuentaParaPagar(user: Usuario, accountId: string | null): Promise<CuentaDePago | null> {
  if (!accountId) return null;
  if (!puedeVerCuentas(user)) throw new Error("Tu usuario no puede mover dinero de las cuentas.");

  const cuenta = await prisma.account.findFirst({
    where: { id: accountId, isActive: true, ...cuentasVisibles(user.organizationId, user.sucursalId) },
    select: { id: true, name: true, last4: true },
  });
  if (!cuenta) throw new Error("Esa cuenta no existe, esta archivada o no es de esta sucursal.");
  return cuenta;
}

export async function registrarEgresoDePago(
  tx: Cliente,
  datos: {
    user: Usuario;
    cuenta: CuentaDePago;
    supplierPaymentId: string;
    amount: Prisma.Decimal | string;
    date: Date;
    concept: string;
  },
): Promise<void> {
  await tx.accountMovement.create({
    data: {
      organizationId: datos.user.organizationId,
      sucursalId: datos.user.sucursalId,
      accountId: datos.cuenta.id,
      date: datos.date,
      direction: "EGRESO",
      amount: datos.amount,
      origin: "PAGO_PROVEEDOR",
      concept: datos.concept,
      supplierPaymentId: datos.supplierPaymentId,
      createdByUserId: datos.user.id,
    },
  });
  await anotarEnCuenta(tx, {
    organizationId: datos.user.organizationId,
    sucursalId: datos.user.sucursalId,
    accountId: datos.cuenta.id,
    type: "MOVIMIENTO_CREADO",
    message: `${datos.concept} por ${formatMoney(Number(datos.amount))} desde ${etiquetaDeCuenta({
      nombre: datos.cuenta.name,
      ultimos4: datos.cuenta.last4,
    })}.`,
    createdByUserId: datos.user.id,
  });
}

/**
 * Quita los egresos de unos pagos que se van a borrar.
 *
 * Revienta si alguno ya esta conciliado: ese movimiento ya se comparo contra el estado de
 * cuenta, y borrarlo por la puerta de atras dejaria el saldo conciliado diciendo una cosa y
 * el banco otra.
 */
export async function quitarEgresosDePagos(
  tx: Cliente,
  datos: { user: Usuario; supplierPaymentIds: string[] },
): Promise<void> {
  if (datos.supplierPaymentIds.length === 0) return;

  const egresos = await tx.accountMovement.findMany({
    where: { supplierPaymentId: { in: datos.supplierPaymentIds } },
    select: {
      id: true,
      accountId: true,
      amount: true,
      concept: true,
      reconciledAt: true,
      account: { select: { name: true, last4: true } },
    },
  });
  if (egresos.length === 0) return;

  if (egresos.some((e) => e.reconciledAt)) {
    throw new Error(
      "Alguno de estos pagos ya tiene su salida conciliada contra el estado de cuenta. Quitale la conciliacion desde la cuenta antes de deshacerlo.",
    );
  }

  await tx.accountMovement.deleteMany({ where: { id: { in: egresos.map((e) => e.id) } } });
  for (const egreso of egresos) {
    await anotarEnCuenta(tx, {
      organizationId: datos.user.organizationId,
      sucursalId: datos.user.sucursalId,
      accountId: egreso.accountId,
      type: "MOVIMIENTO_BORRADO",
      message: `Se deshizo un pago y con el su salida de ${formatMoney(Number(egreso.amount))} desde ${etiquetaDeCuenta(
        { nombre: egreso.account.name, ultimos4: egreso.account.last4 },
      )}: ${egreso.concept}.`,
      createdByUserId: datos.user.id,
    });
  }
}
