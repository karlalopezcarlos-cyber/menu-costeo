import { Decimal } from "decimal.js";

import { prisma } from "@/lib/prisma";

/**
 * Anticipos a proveedor: dinero entregado antes de que llegue el papel.
 *
 * Un anticipo es un `SupplierPayment` sin folio y sin gasto. Eso siempre existio en la base; lo
 * que faltaba era repartirlo. Repartirlo crea un abono normal al documento que trae
 * `fromAdvanceId`: no es dinero nuevo, es un pedazo del anticipo que se le asigna a ese folio.
 *
 * La regla de oro, y la unica forma de no pagar dos veces la misma factura en los numeros:
 *
 *   - Lo que se le PAGO al proveedor, y lo que SALIO en el periodo, dejan fuera las
 *     aplicaciones. El dinero ya se conto el dia del anticipo.
 *   - Lo abonado a CADA DOCUMENTO si las cuenta. El folio quedo cubierto de verdad.
 */

/** Un anticipo con lo que todavia no se ha repartido. */
export type Anticipo = {
  id: string;
  monto: Decimal;
  aplicado: Decimal;
  disponible: Decimal;
  fecha: Date;
  nota: string | null;
  cuentaLabel: string | null;
};

/** Un pedazo de anticipo asignado a un documento. */
export type Reparto = { advanceId: string; monto: Decimal };

/**
 * Reparte un monto entre los anticipos disponibles, del mas viejo al mas nuevo.
 *
 * Del mas viejo primero porque es lo que hace cualquiera con la libreta: se salda lo que lleva
 * mas tiempo colgado. Tambien evita que un anticipo viejo se quede ahi para siempre mientras se
 * consumen los nuevos.
 *
 * Un solo documento puede acabar partido entre dos anticipos, y esta bien: salen dos abonos
 * parciales al mismo folio, que la pantalla ya sabe sumar.
 *
 * Devuelve null si no alcanza, con lo que si habia, para poder decirlo en el mensaje.
 */
export function repartirEntreAnticipos(
  anticipos: Anticipo[],
  monto: Decimal,
): { repartos: Reparto[] } | { falta: Decimal; disponible: Decimal } {
  const disponible = anticipos.reduce((t, a) => t.plus(a.disponible), new Decimal(0));
  if (monto.gt(disponible)) return { falta: monto.minus(disponible), disponible };

  const repartos: Reparto[] = [];
  let porColocar = monto;
  // Ya vienen ordenados por fecha desde la consulta, pero se reordena aqui tambien para que la
  // funcion sea honesta por si sola: una funcion pura no deberia depender del orden que traiga
  // quien la llama.
  const enOrden = [...anticipos].sort((a, b) => a.fecha.getTime() - b.fecha.getTime());
  for (const a of enOrden) {
    if (porColocar.lte(0)) break;
    if (a.disponible.lte(0)) continue;
    const toma = Decimal.min(a.disponible, porColocar);
    repartos.push({ advanceId: a.id, monto: toma });
    porColocar = porColocar.minus(toma);
  }
  return { repartos };
}

/** Lo que queda de un anticipo despues de lo ya repartido. */
export function disponibleDe(monto: Decimal, aplicado: Decimal): Decimal {
  const queda = monto.minus(aplicado);
  // Nunca negativo: si por lo que sea se repartio de mas, lo honesto es decir que no queda nada,
  // no un numero en rojo que invite a seguir repartiendo.
  return queda.lt(0) ? new Decimal(0) : queda;
}

/** Los anticipos de un proveedor con lo que queda de cada uno, del mas viejo al mas nuevo. */
export async function anticiposDelProveedor(
  sucursalId: string,
  supplierId: string,
): Promise<Anticipo[]> {
  const filas = await prisma.supplierPayment.findMany({
    where: { sucursalId, supplierId, folio: null, expenseId: null, fromAdvanceId: null },
    orderBy: [{ paidDate: "asc" }, { createdAt: "asc" }],
    select: {
      id: true,
      amount: true,
      paidDate: true,
      note: true,
      egreso: { select: { account: { select: { name: true, last4: true } } } },
      aplicaciones: { select: { amount: true } },
    },
  });

  return filas.map((f) => {
    const monto = new Decimal(f.amount.toString());
    const aplicado = f.aplicaciones.reduce(
      (t, a) => t.plus(new Decimal(a.amount.toString())),
      new Decimal(0),
    );
    const cuenta = f.egreso?.account;
    return {
      id: f.id,
      monto,
      aplicado,
      disponible: disponibleDe(monto, aplicado),
      fecha: f.paidDate,
      nota: f.note,
      cuentaLabel: cuenta ? (cuenta.last4 ? `${cuenta.name} ****${cuenta.last4}` : cuenta.name) : null,
    };
  });
}

/** Lo que el proveedor nos debe en servicio: la suma de lo que queda sin repartir. */
export function saldoAFavor(anticipos: Anticipo[]): Decimal {
  return anticipos.reduce((t, a) => t.plus(a.disponible), new Decimal(0));
}
