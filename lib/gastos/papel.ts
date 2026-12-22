import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { desgloseDeRecibo, type DesgloseDeRecibo } from "./desglose";

/** La transaccion en curso, o el cliente de siempre cuando se lee fuera de una. */
type Cliente = Prisma.TransactionClient | typeof prisma;

/** Un concepto del papel: un gasto, con lo que impide editarlo. */
export type ConceptoDeGasto = {
  id: string;
  concept: string;
  productId: string | null;
  categoryId: string | null;
  categoryName: string | null;
  /** Monto SIN IVA, tal como se guarda. En texto para no perder decimales en el camino. */
  amount: string;
  ivaRate: string;
  comment: string | null;
  /** Lo que se paga por este concepto: monto mas su IVA. */
  total: number;
  /** La salida de dinero que nacio con el gasto, cuando se capturo pagado. */
  pago: {
    accountName: string;
    accountLast4: string | null;
    amount: number;
    conciliado: boolean;
  } | null;
  /** Lo abonado desde Pagos a proveedores. */
  abonado: number;
  /** Cierto cuando el gasto es la comision de un deposito de venta. */
  esComisionDeDeposito: boolean;
  capturadoPor: string | null;
  capturadoEl: Date;
};

export type PapelDeGasto = {
  /** El gasto por el que se entro; es el que manda los datos del papel. */
  expenseId: string;
  /** El folio del papel, o null cuando el gasto se capturo sin factura. */
  invoiceFolio: string | null;
  /** Para el titulo: el folio, o el concepto cuando no hay folio. */
  label: string;
  sinFolio: boolean;
  date: Date;
  /** La fecha lista para un <input type="date">. */
  dateInput: string;
  supplierId: string | null;
  supplierName: string | null;
  conceptos: ConceptoDeGasto[];
  desglose: DesgloseDeRecibo;
  /**
   * Por que no se puede editar este papel, o null si si se puede. Es del papel entero y no de
   * un concepto: cambiar la fecha o el proveedor los mueve a todos.
   */
  bloqueo: string | null;
  /** A donde mandar a quitar el pago, cuando lo que bloquea son los abonos. */
  paymentHref: string | null;
};

function aFechaInput(fecha: Date): string {
  return fecha.toISOString().slice(0, 10);
}

/**
 * El papel completo al que pertenece un gasto, para abrirlo y corregirlo.
 *
 * Se agrupa igual que la lista Por factura --proveedor + folio + fecha-- y no por folio a
 * secas: el folio de un gasto es texto que escribe quien captura y se repite, asi que juntar
 * por folio nada mas volveria un solo papel siete gastos de fechas distintas. Si la lista y
 * esta pantalla agruparan distinto, el renglon diria "4 conceptos" y al abrirlo saldrian otros.
 *
 * Un gasto sin folio es su propio papel: no tiene con quien juntarse.
 *
 * Devuelve null cuando el gasto no existe o no es de esta sucursal, para que la pagina
 * conteste 404 en vez de enseñar el gasto de otro negocio.
 */
export async function cargarPapelDeGasto(
  sucursalId: string,
  expenseId: string,
  /**
   * Para leerlo DENTRO de una transaccion que ya escribio. Sin esto, corregir y volver a leer
   * en la misma transaccion devolveria lo de antes, y la prueba que escribe y se deshace no
   * podria comprobar nada.
   */
  cliente: Cliente = prisma,
): Promise<PapelDeGasto | null> {
  const base = await cliente.expense.findFirst({
    where: { id: expenseId, sucursalId },
    select: {
      id: true,
      date: true,
      invoiceFolio: true,
      supplierId: true,
      supplier: { select: { id: true, name: true } },
    },
  });
  if (!base) return null;

  const folio = (base.invoiceFolio ?? "").trim();

  const hermanos = folio
    ? await cliente.expense.findMany({
        where: {
          sucursalId,
          date: base.date,
          invoiceFolio: { equals: folio, mode: "insensitive" },
        },
        orderBy: { createdAt: "asc" },
        select: { id: true, supplier: { select: { name: true } } },
      })
    : [];

  // El mismo criterio de la lista: se junta por NOMBRE de proveedor, no por id.
  const nombreBase = base.supplier?.name ?? null;
  const ids = folio
    ? hermanos.filter((h) => (h.supplier?.name ?? null) === nombreBase).map((h) => h.id)
    : [base.id];

  const gastos = await cliente.expense.findMany({
    where: { id: { in: ids } },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      concept: true,
      productId: true,
      categoryId: true,
      amount: true,
      ivaRate: true,
      comment: true,
      createdAt: true,
      category: { select: { name: true } },
      createdBy: { select: { name: true } },
      pago: {
        select: {
          amount: true,
          reconciledAt: true,
          account: { select: { name: true, last4: true } },
        },
      },
      abonos: { select: { amount: true } },
      depositoDeVenta: { select: { id: true } },
    },
  });

  const conceptos: ConceptoDeGasto[] = gastos.map((g) => {
    const amount = g.amount.toString();
    const ivaRate = g.ivaRate.toString();
    return {
      id: g.id,
      concept: g.concept,
      productId: g.productId,
      categoryId: g.categoryId,
      categoryName: g.category?.name ?? null,
      amount,
      ivaRate,
      comment: g.comment,
      total: desgloseDeRecibo([{ amount, ivaRate }]).total,
      pago: g.pago
        ? {
            accountName: g.pago.account.name,
            accountLast4: g.pago.account.last4,
            amount: Number(g.pago.amount),
            conciliado: g.pago.reconciledAt !== null,
          }
        : null,
      abonado: g.abonos.reduce((suma, a) => suma + Number(a.amount), 0),
      esComisionDeDeposito: g.depositoDeVenta !== null,
      capturadoPor: g.createdBy?.name ?? null,
      capturadoEl: g.createdAt,
    };
  });

  return {
    expenseId: base.id,
    invoiceFolio: folio || null,
    label: folio || conceptos[0]?.concept || "Gasto",
    sinFolio: !folio,
    date: base.date,
    dateInput: aFechaInput(base.date),
    supplierId: base.supplierId,
    supplierName: nombreBase,
    conceptos,
    desglose: desgloseDeRecibo(
      conceptos.map((c) => ({ amount: c.amount, ivaRate: c.ivaRate })),
    ),
    ...motivoDeBloqueo(conceptos, base.supplierId),
  };
}

/**
 * Lo que impide tocar el papel, con el mismo criterio con el que no se puede borrar.
 *
 * Son las mismas tres razones de quitarGastosDeUnPapel mas los abonos: un gasto ya abonado
 * cambiado de importe deja el pago sin corresponder, igual que en compras. Basta con que una
 * se cumpla en un concepto para que no se pueda editar ninguno: la fecha y el proveedor son
 * del papel entero.
 */
function motivoDeBloqueo(
  conceptos: ConceptoDeGasto[],
  supplierId: string | null,
): { bloqueo: string | null; paymentHref: string | null } {
  const comision = conceptos.find((c) => c.esComisionDeDeposito);
  if (comision) {
    return {
      bloqueo: `"${comision.concept}" es la comision de un deposito de venta: nacio con el deposito y se corrige deshaciendolo desde Ventas por dia.`,
      paymentHref: null,
    };
  }

  const conciliado = conceptos.find((c) => c.pago?.conciliado);
  if (conciliado) {
    return {
      bloqueo: `La salida de dinero de "${conciliado.concept}" ya esta conciliada contra el estado de cuenta. Quitale la conciliacion desde la cuenta para poder corregir el gasto.`,
      paymentHref: null,
    };
  }

  const abonado = conceptos.reduce((suma, c) => suma + c.abonado, 0);
  if (abonado > 0) {
    return {
      bloqueo: `Este gasto ya tiene abonos registrados en Pagos, asi que no se puede editar: cambiarle el importe o el proveedor dejaria el pago sin corresponder.`,
      paymentHref: supplierId ? `/payments/${supplierId}` : "/payments",
    };
  }

  return { bloqueo: null, paymentHref: null };
}
