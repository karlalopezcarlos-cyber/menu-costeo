import { prisma } from "@/lib/prisma";
import type { Cliente } from "@/lib/gente/sucursal";
import { computeDueInfo } from "@/lib/payments/credit";
import { creditoDeLaNota } from "@/lib/notas-de-credito/credito";
import { loQueSeLeDebe } from "@/lib/payments/deuda";
import { totalDeGasto } from "@/lib/gastos/desglose";

/**
 * Lo que se le debe a un proveedor sale de dos lados, no de uno:
 *
 *   - Las COMPRAS, agrupadas por folio. Cada folio marcado como pagado genera un SupplierPayment
 *     por su total, y cada adelanto (folio null) resta directo.
 *   - Los GASTOS con proveedor: renta, nomina, el garrafon de agua. No pasan por el flujo de
 *     compras y por eso no tienen folio; durante un tiempo eso los dejo fuera de esta pantalla
 *     por completo, asi que un proveedor al que solo se le capturaban gastos aparecia en $0.00.
 *     Cada gasto cuenta como su propio documento por pagar y se abona con `expenseId`.
 *
 * Los gastos SIN proveedor no entran, y no es un olvido: son los renglones de resumen mensual
 * (gastos de personal, gastos fijos) que no se le deben a nadie en particular. Esta pantalla
 * esta organizada por proveedor y ahi no tendrian a quien colgarse.
 *
 * Las dos se miden con la misma vara: lo que dice el papel, con impuesto incluido. Para las
 * compras eso no es el campo que esta guardado -`totalPrice` es el subtotal- sino el subtotal mas
 * sus tasas; el porque esta en `loQueSeLeDebe`.
 */
export async function computeAllSupplierBalances(
  sucursalId: string,
  /**
   * Corta el saldo a una fecha: solo cuentan los documentos y los abonos de ese dia o antes.
   * Sin ella se lee todo el historial, que es lo que quiere la pantalla de Pagos. El Estado de
   * Resultados si la usa, porque su saldo es "al cierre del periodo".
   *
   * El cargo se corta por la fecha del documento y el abono por la fecha en que salio el
   * dinero; no son la misma fecha y cortar las dos por el documento esconderia pagos.
   */
  hasta?: Date,
  /**
   * De donde leer. Por omision la conexion normal, que es lo que quieren las pantallas. Se
   * puede pasar la `tx` de una transaccion para que una prueba lea lo que ella misma acaba de
   * escribir y luego lo revierta: sin esto, la prueba consulta por otra conexion y no ve nada
   * de lo que escribio, asi que no puede afirmar nada sobre el saldo. Mismo patron que en
   * `computeInventarioAlCorte` y `loadOrgRecipeGraph`.
   */
  cliente: Cliente = prisma,
): Promise<Map<string, { totalPurchased: number; totalPaid: number; balance: number }>> {
  const hastaDoc = hasta ? { lte: hasta } : undefined;
  const [purchaseGroups, expenseGroups, paymentGroups, gastosYaPagados, notasDeCredito] =
    await Promise.all([
    // Se agrupa tambien por tasas porque el impuesto se calcula por tasa y luego se suma: una
    // misma factura puede traer renglones con IVA distinto.
    cliente.purchase.groupBy({
      by: ["supplierId", "ivaRate", "iepsRate"],
      where: { sucursalId, supplierId: { not: null }, purchaseDate: hastaDoc },
      _sum: { totalPrice: true },
    }),
    // Gasto por gasto y no agrupado por tasa: lo que se le debe se redondea al centavo en cada
    // documento, igual que el egreso con que se paga. Redondear la suma de todos da un resultado
    // distinto al de sumar los redondeados, y esa diferencia es justo el centavo que no cuadraba.
    cliente.expense.findMany({
      where: { sucursalId, supplierId: { not: null }, date: hastaDoc },
      select: { supplierId: true, amount: true, ivaRate: true },
    }),
    cliente.supplierPayment.groupBy({
      by: ["supplierId"],
      // Las aplicaciones de anticipo quedan fuera: ese dinero ya se conto el dia que se
      // entrego el anticipo. Contarlo otra vez al repartirlo dejaria al proveedor pagado dos
      // veces. Las sumas POR DOCUMENTO, mas abajo, si las cuentan: el folio si quedo cubierto.
      where: { sucursalId, paidDate: hastaDoc, fromAdvanceId: null },
      _sum: { amount: true },
    }),
    // Gastos que se capturaron eligiendo cuenta: ya salio el dinero, no se deben.
    cliente.expense.findMany({
      where: {
        sucursalId,
        supplierId: { not: null },
        pago: hasta ? { is: { date: { lte: hasta } } } : { isNot: null },
      },
      select: { supplierId: true, pago: { select: { amount: true } } },
    }),
    // Las notas de credito BAJAN lo que se le debe; no suben lo pagado. Es la diferencia entre
    // "la compra se deshizo" y "ya le pague": contarlas como pago dejaria la pantalla diciendo
    // que al proveedor se le entregaron cantidades que nunca salieron de la caja.
    //
    // Las dos clases cuentan: una devolucion y un descuento bajan la deuda igual.
    cliente.notaDeCreditoItem.findMany({
      where: { nota: { sucursalId, date: hastaDoc } },
      select: {
        amount: true,
        ivaRate: true,
        iepsRate: true,
        nota: { select: { supplierId: true } },
      },
    }),
  ]);

  const cargadoPorProveedor = new Map<string, number>();
  const sumar = (supplierId: string, monto: number) => {
    cargadoPorProveedor.set(supplierId, (cargadoPorProveedor.get(supplierId) ?? 0) + monto);
  };
  for (const g of purchaseGroups) {
    sumar(
      g.supplierId as string,
      loQueSeLeDebe([{ totalPrice: g._sum.totalPrice ?? 0, ivaRate: g.ivaRate, iepsRate: g.iepsRate }]),
    );
  }
  for (const g of expenseGroups) {
    sumar(g.supplierId as string, totalDeGasto(g.amount, Number(g.ivaRate)));
  }

  // Se agrupan por proveedor Y por tasa antes de sumar, igual que las compras: el impuesto se
  // calcula por tasa y luego se suma, porque una misma nota puede traer renglones con IVA
  // distinto. Sumar primero y aplicar una tasa promedio da centavos de diferencia contra la
  // compra que se esta acreditando, y esos centavos son justo los que dejan un folio sin poder
  // darse por pagado.
  const notasPorProveedorYTasa = new Map<string, typeof notasDeCredito>();
  for (const renglon of notasDeCredito) {
    const clave = `${renglon.nota.supplierId}|${renglon.ivaRate}|${renglon.iepsRate}`;
    notasPorProveedorYTasa.set(clave, [...(notasPorProveedorYTasa.get(clave) ?? []), renglon]);
  }
  for (const [clave, renglones] of notasPorProveedorYTasa) {
    sumar(clave.split("|")[0], -creditoDeLaNota(renglones));
  }

  const paidBySupplier = new Map(paymentGroups.map((g) => [g.supplierId, Number(g._sum.amount ?? 0)]));
  for (const g of gastosYaPagados) {
    const supplierId = g.supplierId as string;
    paidBySupplier.set(supplierId, (paidBySupplier.get(supplierId) ?? 0) + Number(g.pago?.amount ?? 0));
  }

  const supplierIds = new Set([...cargadoPorProveedor.keys(), ...paidBySupplier.keys()]);
  const result = new Map<string, { totalPurchased: number; totalPaid: number; balance: number }>();
  for (const supplierId of supplierIds) {
    const totalPurchased = cargadoPorProveedor.get(supplierId) ?? 0;
    const totalPaid = paidBySupplier.get(supplierId) ?? 0;
    result.set(supplierId, { totalPurchased, totalPaid, balance: totalPurchased - totalPaid });
  }
  return result;
}

/**
 * Cuanto se ha cubierto de cada gasto. Dos fuentes, y las dos cuentan:
 *
 *   - Los abonos hechos desde Pagos (`SupplierPayment.expenseId`).
 *   - El egreso que se genero al capturar el gasto, cuando ahi mismo se eligio una cuenta. Ese
 *     gasto nacio pagado: el dinero ya salio de la caja. Si no se contara aqui, aparecaria
 *     debiendose en Pagos y alguien lo pagaria por segunda vez.
 *
 * Se devuelve en numero y no en Decimal porque todos los que lo usan comparan contra totales que
 * ya venian en numero; la unica resta que importa lleva su tolerancia de medio centavo.
 */
export async function abonosPorGasto(
  sucursalId: string,
  expenseIds?: string[],
): Promise<Map<string, number>> {
  const filtro = expenseIds ? { id: { in: expenseIds } } : {};
  const [abonos, conEgresoPropio] = await Promise.all([
    prisma.supplierPayment.groupBy({
      by: ["expenseId"],
      where: { sucursalId, expenseId: expenseIds ? { in: expenseIds } : { not: null } },
      _sum: { amount: true },
    }),
    prisma.expense.findMany({
      where: { sucursalId, supplierId: { not: null }, pago: { isNot: null }, ...filtro },
      select: { id: true, pago: { select: { amount: true } } },
    }),
  ]);

  const porGasto = new Map<string, number>();
  const sumar = (id: string, monto: number) => porGasto.set(id, (porGasto.get(id) ?? 0) + monto);
  for (const a of abonos) {
    if (a.expenseId) sumar(a.expenseId, Number(a._sum.amount ?? 0));
  }
  for (const g of conEgresoPropio) {
    if (g.pago) sumar(g.id, Number(g.pago.amount));
  }
  return porGasto;
}

/**
 * Documentos vencidos y proximo vencimiento por proveedor, para la lista de cuentas por pagar.
 *
 * Un documento cuenta como vencido cuando ya paso su fecha limite (su fecha + los dias de
 * credito del proveedor) y todavia le falta por abonar. Cuenta igual un folio de compra que un
 * gasto: para quien cobra, una renta vencida es tan vencida como una factura.
 */
export async function computeOverdueBySupplier(
  sucursalId: string,
  creditDaysBySupplier: Map<string, number | null>,
): Promise<Map<string, { overdueCount: number; nextDueDays: number | null }>> {
  const [purchaseGroups, expenses, folioPayments, gastoPayments] = await Promise.all([
    prisma.purchase.groupBy({
      by: ["supplierId", "folio", "ivaRate", "iepsRate"],
      where: { sucursalId, supplierId: { not: null } },
      _sum: { totalPrice: true },
      _min: { purchaseDate: true },
    }),
    prisma.expense.findMany({
      where: { sucursalId, supplierId: { not: null } },
      select: { id: true, supplierId: true, date: true, amount: true, ivaRate: true },
    }),
    prisma.supplierPayment.groupBy({
      by: ["supplierId", "folio"],
      where: { sucursalId, folio: { not: null } },
      _sum: { amount: true },
    }),
    abonosPorGasto(sucursalId),
  ]);

  const paidByKey = new Map(
    folioPayments.map((g) => [`${g.supplierId}:${g.folio}`, Number(g._sum.amount ?? 0)]),
  );
  const paidByExpense = gastoPayments;

  const result = new Map<string, { overdueCount: number; nextDueDays: number | null }>();

  const considerar = (supplierId: string, fecha: Date, total: number, abonado: number) => {
    const creditDays = creditDaysBySupplier.get(supplierId);
    if (creditDays === null || creditDays === undefined) return;
    if (abonado >= total - 0.005) return; // ya esta cubierto

    const due = computeDueInfo(fecha, creditDays);
    if (!due) return;

    const current = result.get(supplierId) ?? { overdueCount: 0, nextDueDays: null };
    if (due.daysLeft < 0) {
      current.overdueCount += 1;
    } else if (current.nextDueDays === null || due.daysLeft < current.nextDueDays) {
      current.nextDueDays = due.daysLeft;
    }
    result.set(supplierId, current);
  };

  // Los subgrupos por tasa se vuelven a plegar por folio: un folio es un documento por pagar,
  // aunque dentro traiga renglones con impuestos distintos.
  const folios = new Map<string, { supplierId: string; folio: number; fecha: Date; total: number }>();
  for (const group of purchaseGroups) {
    const supplierId = group.supplierId as string;
    const purchaseDate = group._min.purchaseDate;
    if (!purchaseDate) continue;
    const clave = `${supplierId}:${group.folio}`;
    const actual =
      folios.get(clave) ?? { supplierId, folio: group.folio, fecha: purchaseDate, total: 0 };
    actual.total += loQueSeLeDebe([
      { totalPrice: group._sum.totalPrice ?? 0, ivaRate: group.ivaRate, iepsRate: group.iepsRate },
    ]);
    if (purchaseDate < actual.fecha) actual.fecha = purchaseDate;
    folios.set(clave, actual);
  }

  for (const f of folios.values()) {
    considerar(f.supplierId, f.fecha, f.total, paidByKey.get(`${f.supplierId}:${f.folio}`) ?? 0);
  }

  for (const gasto of expenses) {
    considerar(
      gasto.supplierId as string,
      gasto.date,
      totalDeGasto(gasto.amount, Number(gasto.ivaRate)),
      paidByExpense.get(gasto.id) ?? 0,
    );
  }

  return result;
}

export type SupplierDailyMovement = {
  supplierId: string;
  /** Dia en formato YYYY-MM-DD, para comparar contra los filtros de fecha sin lios de zona. */
  day: string;
  purchased: number;
  paid: number;
};

/**
 * Movimientos por proveedor y por dia, para que la lista de cuentas por pagar pueda recalcular
 * sus totales en pantalla al cambiar el periodo, sin volver al servidor en cada tecla.
 *
 * Se agrupa por dia (no por movimiento) porque lo unico que necesita la lista son sumas: con un
 * ano de operacion y diez proveedores son unos cuantos cientos de renglones, no miles.
 */
export async function loadSupplierDailyMovements(sucursalId: string): Promise<SupplierDailyMovement[]> {
  const [purchaseGroups, expenseGroups, paymentGroups, gastosYaPagados] = await Promise.all([
    prisma.purchase.groupBy({
      by: ["supplierId", "purchaseDate", "ivaRate", "iepsRate"],
      where: { sucursalId, supplierId: { not: null } },
      _sum: { totalPrice: true },
    }),
    // Gasto por gasto, por la misma razon que en computeAllSupplierBalances: el redondeo al
    // centavo es por documento.
    prisma.expense.findMany({
      where: { sucursalId, supplierId: { not: null } },
      select: { supplierId: true, date: true, amount: true, ivaRate: true },
    }),
    prisma.supplierPayment.groupBy({
      by: ["supplierId", "paidDate"],
      // Igual que arriba: repartir un anticipo no saca un peso de ninguna cuenta ese dia.
      where: { sucursalId, fromAdvanceId: null },
      _sum: { amount: true },
    }),
    // Un gasto que nacio pagado tambien es dinero que salio, aunque no haya SupplierPayment: el
    // egreso quedo colgado del gasto. Sin esto la columna "Pagado en el periodo" se quedaba
    // corta -el cargo del gasto si aparecia y su pago no- y el renglon parecia deberse.
    // La misma regla que usa computeAllSupplierBalances para el saldo.
    prisma.expense.findMany({
      where: { sucursalId, supplierId: { not: null }, pago: { isNot: null } },
      select: { supplierId: true, pago: { select: { amount: true, date: true } } },
    }),
  ]);

  const porClave = new Map<string, SupplierDailyMovement>();
  const dia = (d: Date) => d.toISOString().slice(0, 10);

  const acumular = (supplierId: string, day: string, campo: "purchased" | "paid", valor: number) => {
    const clave = `${supplierId}:${day}`;
    const actual = porClave.get(clave) ?? { supplierId, day, purchased: 0, paid: 0 };
    actual[campo] += valor;
    porClave.set(clave, actual);
  };

  for (const g of purchaseGroups) {
    acumular(
      g.supplierId as string,
      dia(g.purchaseDate),
      "purchased",
      loQueSeLeDebe([{ totalPrice: g._sum.totalPrice ?? 0, ivaRate: g.ivaRate, iepsRate: g.iepsRate }]),
    );
  }
  for (const g of expenseGroups) {
    acumular(
      g.supplierId as string,
      dia(g.date),
      "purchased",
      totalDeGasto(g.amount, Number(g.ivaRate)),
    );
  }
  for (const g of paymentGroups) {
    acumular(g.supplierId, dia(g.paidDate), "paid", Number(g._sum.amount ?? 0));
  }
  // Se fecha con el dia del egreso y no con el del gasto: la columna habla de cuando salio el
  // dinero de la cuenta, y nada obliga a que sea el mismo dia en que se capturo el gasto.
  for (const g of gastosYaPagados) {
    if (!g.pago) continue;
    acumular(g.supplierId as string, dia(g.pago.date), "paid", Number(g.pago.amount));
  }

  return [...porClave.values()];
}
