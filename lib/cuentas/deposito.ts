import Decimal from "decimal.js";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";

export {
  TOLERANCIA_DEPOSITO,
  comisionDeTerminal,
  desglosarReparto,
  problemaDeDeposito,
  type RenglonDeposito,
  type RenglonDesglosado,
} from "./reglas";

/**
 * El deposito de la venta de un dia.
 *
 * Lo que se vendio y lo que entro a las cuentas tienen que ser el mismo numero. Cuando no lo
 * son, o falta dinero o falta capturar una venta, y las dos cosas hay que verlas el mismo dia,
 * no en el corte de fin de mes.
 *
 * Por eso depositar un dia lo cierra: mientras exista el deposito, la venta de ese dia no se
 * puede tocar. Si se pudiera editar, el dinero en las cuentas dejaria de explicar la venta y
 * nadie se enteraria, porque nadie vuelve a mirar un dia que ya se cerro.
 */


export function fechaDeDia(dateKey: string): Date {
  return new Date(`${dateKey}T00:00:00.000Z`);
}

export function claveDeDia(fecha: Date): string {
  return fecha.toISOString().slice(0, 10);
}

/** Lo que se vendio ese dia CON IVA: es el dinero que entro, que es lo que se deposita. */
export async function ventaDelDia(
  organizationId: string,
  sucursalId: string,
  dateKey: string,
): Promise<number> {
  const ventas = await prisma.dailySale.findMany({
    where: { organizationId, sucursalId, date: fechaDeDia(dateKey) },
    select: { quantitySold: true, unitPrice: true },
  });
  return ventas
    .reduce((suma, v) => suma.plus(new Decimal(v.quantitySold).times(v.unitPrice)), new Decimal(0))
    .toDecimalPlaces(2)
    .toNumber();
}

export type ResumenDeposito = {
  id: string;
  dateKey: string;
  ventaTotal: number;
  comision: number;
  /** A que cuentas se mando, para decirlo en la tabla sin abrir el deposito. */
  destinos: { cuenta: string; monto: number }[];
  quien: string;
  cuando: Date;
};

/** Los depositos de un periodo, por dia, para pintar la columna de "Ventas por dia". */
export async function cargarDepositos(
  organizationId: string,
  sucursalId: string,
  desde: Date,
  hasta: Date,
): Promise<Map<string, ResumenDeposito>> {
  const depositos = await prisma.saleDeposit.findMany({
    where: { organizationId, sucursalId, date: { gte: desde, lte: hasta } },
    select: {
      id: true,
      date: true,
      saleTotal: true,
      commission: true,
      createdAt: true,
      createdBy: { select: { name: true, email: true } },
      movements: {
        select: { amount: true, account: { select: { name: true } } },
        orderBy: { amount: "desc" },
      },
    },
  });

  return new Map(
    depositos.map((d) => [
      claveDeDia(d.date),
      {
        id: d.id,
        dateKey: claveDeDia(d.date),
        ventaTotal: Number(d.saleTotal),
        comision: Number(d.commission),
        destinos: d.movements.map((m) => ({ cuenta: m.account.name, monto: Number(m.amount) })),
        quien: d.createdBy?.name?.trim() || d.createdBy?.email || "Alguien que ya no esta",
        cuando: d.createdAt,
      },
    ]),
  );
}

type Cliente = Prisma.TransactionClient | typeof prisma;

/**
 * Revienta si ese dia ya se deposito.
 *
 * La llaman todas las acciones que tocan ventas, no solo la pantalla: la pantalla esconde el
 * boton, pero una pestana vieja o una importacion siguen mandando. Un dia cerrado se vuelve a
 * abrir quitando su deposito, que es una decision con nombre y hora, no un efecto secundario.
 */
export async function exigirDiaSinDeposito(
  cliente: Cliente,
  datos: { organizationId: string; sucursalId: string; date: Date },
): Promise<void> {
  const deposito = await cliente.saleDeposit.findUnique({
    where: {
      organizationId_sucursalId_date: {
        organizationId: datos.organizationId,
        sucursalId: datos.sucursalId,
        date: datos.date,
      },
    },
    select: { id: true },
  });
  if (!deposito) return;

  const dia = datos.date.toLocaleDateString("es-MX", {
    timeZone: "UTC",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  throw new Error(
    `La venta del ${dia} ya se mando a las cuentas y por eso esta cerrada. Para cambiarla, quita primero el deposito de ese dia desde Ventas por dia.`,
  );
}

/**
 * El mismo candado pero para varios dias de golpe, que es como llegan las importaciones.
 *
 * Una carga de ventas se revisa completa antes de escribir nada: si trae un dia ya depositado,
 * no entra ninguno. Dejarla pasar a medias seria peor, porque la mitad del archivo quedaria
 * cargada y nadie sabria cual mitad.
 */
export async function exigirDiasSinDeposito(
  cliente: Cliente,
  datos: { organizationId: string; sucursalId: string; fechas: Date[] },
): Promise<void> {
  const unicas = [...new Map(datos.fechas.map((f) => [f.getTime(), f])).values()];
  if (unicas.length === 0) return;

  const depositados = await cliente.saleDeposit.findMany({
    where: { organizationId: datos.organizationId, sucursalId: datos.sucursalId, date: { in: unicas } },
    select: { date: true },
    orderBy: { date: "asc" },
  });
  if (depositados.length === 0) return;

  const dias = depositados.map((d) =>
    d.date.toLocaleDateString("es-MX", { timeZone: "UTC", day: "numeric", month: "long" }),
  );
  throw new Error(
    `${dias.length === 1 ? "El dia" : "Los dias"} ${dias.join(", ")} ya ${
      dias.length === 1 ? "se mando" : "se mandaron"
    } a las cuentas y por eso ${dias.length === 1 ? "esta cerrado" : "estan cerrados"}. Quita ${
      dias.length === 1 ? "ese deposito" : "esos depositos"
    } desde Ventas por dia antes de volver a cargar.`,
  );
}
