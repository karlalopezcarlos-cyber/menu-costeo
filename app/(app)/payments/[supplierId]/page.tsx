import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { puedeVerCuentas } from "@/lib/cuentas/acceso";
import { cargarCuentasConSaldo, etiquetaDeCuenta } from "@/lib/cuentas/cuentas";
import { formatPurchaseFolio } from "@/lib/purchases/folio";
import { creditoDeLaNota } from "@/lib/notas-de-credito/credito";
import { computeDueInfo } from "@/lib/payments/credit";
import { claveDeFolio, claveDeGasto } from "@/lib/payments/documentos";
import { loQueSeLeDebe } from "@/lib/payments/deuda";
import { totalDeGasto } from "@/lib/gastos/desglose";
import { anticiposDelProveedor, saldoAFavor as sumarSaldoAFavor } from "@/lib/payments/anticipos";
import { todayDateInputValue } from "@/lib/date-inputs";
import SupplierPaymentsManager, {
  type AnticipoFila,
  type DocumentoRow,
  type OrphanedFolioRow,
} from "./SupplierPaymentsManager";

export default async function SupplierPaymentsPage({
  params,
}: {
  params: Promise<{ supplierId: string }>;
}) {
  const { supplierId } = await params;
  const user = await requireSucursalContext();

  const [supplier, allSuppliers, purchases, gastos, payments, notasDeCredito] = await Promise.all([
    prisma.supplier.findFirst({ where: { id: supplierId, organizationId: user.organizationId } }),
    prisma.supplier.findMany({
      where: { organizationId: user.organizationId },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    prisma.purchase.findMany({
      where: { sucursalId: user.sucursalId, supplierId },
      select: {
        folio: true,
        purchaseDate: true,
        totalPrice: true,
        // Las tasas congeladas del renglon: con ellas se sabe cuanto hay que pagarle de verdad.
        ivaRate: true,
        iepsRate: true,
        invoiceFolio: true,
      },
    }),
    // Los gastos de este proveedor son documentos por pagar igual que los folios: no pasan
    // por compras, asi que no tienen folio, y sin esto no aparecian en ningun lado.
    prisma.expense.findMany({
      where: { sucursalId: user.sucursalId, supplierId },
      select: {
        id: true,
        date: true,
        concept: true,
        amount: true,
        ivaRate: true,
        invoiceFolio: true,
        // El egreso con que se pago al capturarlo, si se eligio cuenta: ese gasto ya se pago.
        pago: {
          select: { amount: true, date: true, account: { select: { name: true, last4: true } } },
        },
      },
    }),
    prisma.supplierPayment.findMany({
      where: { sucursalId: user.sucursalId, supplierId },
      // Con que cuenta se pago. Viene del egreso, que es donde de verdad vive ese dato: el
      // pago solo dice cuanto y cuando.
      include: { egreso: { select: { account: { select: { name: true, last4: true } } } } },
    }),
    // Las notas de credito de este proveedor. Las que nombran un folio le bajan el total a ESE
    // documento; las que no, son saldo a favor y ya vienen restadas del saldo general.
    prisma.notaDeCredito.findMany({
      where: { sucursalId: user.sucursalId, supplierId },
      select: {
        folio: true,
        tipo: true,
        date: true,
        purchaseFolio: true,
        items: { select: { amount: true, ivaRate: true, iepsRate: true } },
      },
    }),
  ]);
  if (!supplier) notFound();

  // Un folio puede tener varios abonos (pagos parciales); se suman para saber cuanto se ha
  // cubierto de ese folio en total, y se guarda la fecha del abono mas reciente para mostrarla
  // como "fecha de pago" del folio.
  const abonadoByFolio = new Map<number, number>();
  const lastPaidDateByFolio = new Map<number, Date>();
  for (const payment of payments) {
    if (payment.folio === null) continue;
    abonadoByFolio.set(payment.folio, (abonadoByFolio.get(payment.folio) ?? 0) + Number(payment.amount));
    const current = lastPaidDateByFolio.get(payment.folio);
    if (!current || payment.paidDate > current) {
      lastPaidDateByFolio.set(payment.folio, payment.paidDate);
    }
  }

  const abonadoByGasto = new Map<string, number>();
  const lastPaidDateByGasto = new Map<string, Date>();
  for (const payment of payments) {
    if (payment.expenseId === null) continue;
    abonadoByGasto.set(
      payment.expenseId,
      (abonadoByGasto.get(payment.expenseId) ?? 0) + Number(payment.amount),
    );
    const current = lastPaidDateByGasto.get(payment.expenseId);
    if (!current || payment.paidDate > current) {
      lastPaidDateByGasto.set(payment.expenseId, payment.paidDate);
    }
  }

  /**
   * Con que cuenta se pago cada documento.
   *
   * Es un conjunto y no un nombre porque un folio puede llevar varios abonos, y nada obliga a
   * que salgan todos del mismo lado: la mitad del efectivo y la mitad del banco es normal.
   * Un pago sin egreso no aporta nada aqui: quedo registrado sin decir de donde salio.
   */
  const cuentasByFolio = new Map<number, Set<string>>();
  const cuentasByGasto = new Map<string, Set<string>>();
  for (const payment of payments) {
    const cuenta = payment.egreso?.account;
    if (!cuenta) continue;
    const etiqueta = etiquetaDeCuenta({ nombre: cuenta.name, ultimos4: cuenta.last4 });
    if (payment.folio !== null) {
      cuentasByFolio.set(payment.folio, (cuentasByFolio.get(payment.folio) ?? new Set()).add(etiqueta));
    } else if (payment.expenseId !== null) {
      cuentasByGasto.set(
        payment.expenseId,
        (cuentasByGasto.get(payment.expenseId) ?? new Set()).add(etiqueta),
      );
    }
  }

  /** Varias cuentas en un mismo documento se listan; ninguna se queda sin decir. */
  function nombresDeCuenta(cuentas: Set<string> | undefined): string | null {
    if (!cuentas || cuentas.size === 0) return null;
    return [...cuentas].sort().join(" + ");
  }

  // Lo acreditado contra cada folio de compra. Baja el TOTAL del documento, no sube lo
  // abonado: el folio no se pago, se encogio. Sumarlo como abono diria que salio dinero que
  // nunca salio, y la fecha de pago del folio apuntaria a un pago que no existe.
  const acreditadoByFolio = new Map<number, number>();
  for (const nota of notasDeCredito) {
    if (nota.purchaseFolio === null) continue;
    acreditadoByFolio.set(
      nota.purchaseFolio,
      (acreditadoByFolio.get(nota.purchaseFolio) ?? 0) + creditoDeLaNota(nota.items),
    );
  }

  const byFolio = new Map<
    number,
    { dateValue: number; dateLabel: string; total: number; invoiceFolio: string | null }
  >();
  for (const purchase of purchases) {
    const existing = byFolio.get(purchase.folio);
    const amount = loQueSeLeDebe([purchase]);
    if (existing) {
      existing.total += amount;
    } else {
      byFolio.set(purchase.folio, {
        dateValue: purchase.purchaseDate.getTime(),
        dateLabel: purchase.purchaseDate.toLocaleDateString("es-MX", { timeZone: "UTC" }),
        total: amount,
        // Todos los renglones de un folio comparten la misma factura; basta el primero.
        invoiceFolio: purchase.invoiceFolio,
      });
    }
  }

  const folioRows: DocumentoRow[] = [...byFolio.entries()]
    .map(([folio, data]) => {
      const abonado = abonadoByFolio.get(folio) ?? 0;
      const acreditado = acreditadoByFolio.get(folio) ?? 0;
      // Lo que de verdad queda por pagar de este folio. No baja de cero: una nota por mas de lo
      // que decia la factura dejaria el documento en negativo y se leeria como que el proveedor
      // te debe a ti, cuando lo que sobra es saldo a favor y ya esta contado en el saldo general.
      const total = Math.max(data.total - acreditado, 0);
      const lastPaidDate = lastPaidDateByFolio.get(folio) ?? null;
      const isPaid = abonado >= total - 0.005;
      // El vencimiento solo interesa mientras el folio siga debiendose.
      const due = isPaid ? null : computeDueInfo(new Date(data.dateValue), supplier.creditDays);
      return {
        docKey: claveDeFolio(folio),
        kind: "folio" as const,
        concepto: null,
        folio,
        folioLabel: formatPurchaseFolio(folio),
        invoiceFolio: data.invoiceFolio,
        dateLabel: data.dateLabel,
        dateValue: data.dateValue,
        total,
        acreditado,
        abonado,
        isPaid,
        paidDateLabel: lastPaidDate ? lastPaidDate.toLocaleDateString("es-MX", { timeZone: "UTC" }) : null,
        cuentaLabel: nombresDeCuenta(cuentasByFolio.get(folio)),
        dueDateLabel: due?.dueDateLabel ?? null,
        dueLabel: due?.label ?? null,
        dueState: due?.state ?? null,
      };
    });

  const gastoRows: DocumentoRow[] = gastos.map((gasto) => {
    // Lo que se le debe es el monto con su IVA: el gasto guarda el subtotal.
    const total = totalDeGasto(gasto.amount, Number(gasto.ivaRate));
    const abonado = (abonadoByGasto.get(gasto.id) ?? 0) + Number(gasto.pago?.amount ?? 0);
    const lastPaidDate = lastPaidDateByGasto.get(gasto.id) ?? gasto.pago?.date ?? null;
    const isPaid = abonado >= total - 0.005;
    const due = isPaid ? null : computeDueInfo(gasto.date, supplier.creditDays);
    return {
      docKey: claveDeGasto(gasto.id),
      kind: "gasto" as const,
      concepto: gasto.concept,
      folio: null,
      folioLabel: gasto.concept,
      invoiceFolio: gasto.invoiceFolio,
      dateLabel: gasto.date.toLocaleDateString("es-MX", { timeZone: "UTC" }),
      dateValue: gasto.date.getTime(),
      total,
      // Un gasto no se acredita con nota de credito: esas acreditan compras.
      acreditado: 0,
      abonado,
      isPaid,
      paidDateLabel: lastPaidDate ? lastPaidDate.toLocaleDateString("es-MX", { timeZone: "UTC" }) : null,
      // El gasto puede traer su cuenta por dos caminos: el egreso con que nacio pagado, o los
      // abonos que se le hicieron despues desde esta pantalla.
      cuentaLabel: nombresDeCuenta(
        new Set([
          ...(cuentasByGasto.get(gasto.id) ?? []),
          ...(gasto.pago?.account
            ? [etiquetaDeCuenta({ nombre: gasto.pago.account.name, ultimos4: gasto.pago.account.last4 })]
            : []),
        ]),
      ),
      dueDateLabel: due?.dueDateLabel ?? null,
      dueLabel: due?.label ?? null,
      dueState: due?.state ?? null,
    };
  });

  // Lo mas reciente primero. Se ordena por fecha y no por folio porque ya no todos los
  // documentos tienen folio, y un gasto del lunes tiene que caer entre las compras del lunes.
  const documentos: DocumentoRow[] = [...folioRows, ...gastoRows].sort(
    (a, b) => b.dateValue - a.dateValue || b.folioLabel.localeCompare(a.folioLabel),
  );

  // Pagos "huerfanos": tienen folio pero ese folio ya no tiene ninguna compra (se elimino la
  // compra sin quitar antes el pago -- ya no se puede prevenir esto para datos viejos, pero se
  // muestran aqui para que se puedan quitar y el saldo del proveedor vuelva a cuadrar).
  const orphanedFolioRows: OrphanedFolioRow[] = [...abonadoByFolio.entries()]
    .filter(([folio]) => !byFolio.has(folio))
    .map(([folio, amount]) => {
      const lastPaidDate = lastPaidDateByFolio.get(folio) ?? null;
      return {
        docKey: claveDeFolio(folio),
        kind: "folio" as const,
        concepto: null,
        folio,
        folioLabel: formatPurchaseFolio(folio),
        amount,
        paidDateLabel: lastPaidDate ? lastPaidDate.toLocaleDateString("es-MX", { timeZone: "UTC" }) : null,
      };
    })
    .sort((a, b) => b.folio - a.folio);

  // Los anticipos: dinero entregado que todavia no se le asigna a ninguna factura. Aqui caen
  // tambien los abonos sueltos que se capturaron antes de que esto existiera, y esta bien: son
  // exactamente lo mismo, dinero a cuenta del proveedor sin documento al cual colgarse.
  const anticiposCrudos = await anticiposDelProveedor(user.sucursalId, supplierId);
  const anticipos: AnticipoFila[] = anticiposCrudos
    .map((a) => ({
      id: a.id,
      fechaLabel: a.fecha.toLocaleDateString("es-MX", { timeZone: "UTC" }),
      monto: a.monto.toNumber(),
      aplicado: a.aplicado.toNumber(),
      disponible: a.disponible.toNumber(),
      nota: a.nota,
      cuentaLabel: a.cuentaLabel,
    }))
    .reverse();
  const saldoAFavor = sumarSaldoAFavor(anticiposCrudos).toNumber();

  const totalPurchased =
    loQueSeLeDebe(purchases) +
    gastos.reduce((sum, g) => sum + totalDeGasto(g.amount, Number(g.ivaRate)), 0);
  // Un gasto puede nacer pagado: al capturarlo se elige la cuenta y el egreso queda colgado del
  // gasto, sin pasar nunca por supplierPayment. El renglon ya contaba ese dinero como abonado
  // -por eso se veia "Pagado"- pero la tarjeta no, asi que el saldo seguia cobrando algo que ya
  // habia salido de la caja. Es la misma regla que ya usaba computeAllSupplierBalances para la
  // lista de proveedores; aqui se habia quedado fuera.
  const pagadoAlCapturar = gastos.reduce((sum, g) => sum + Number(g.pago?.amount ?? 0), 0);
  const totalPaid =
    payments.reduce((sum, p) => sum + Number(p.amount), 0) + pagadoAlCapturar;
  const balance = totalPurchased - totalPaid;

  // Sin el panel de Cuentas se registra el pago al proveedor pero no de donde salio el dinero:
  // ese permiso es justo lo que separa anotar la deuda de mover la caja.
  const cuentas = puedeVerCuentas(user)
    ? (await cargarCuentasConSaldo(user.organizationId, user.sucursalId)).map((c) => ({
        id: c.id,
        name: c.nombre,
      }))
    : [];

  return (
    <SupplierPaymentsManager
      supplier={{ id: supplier.id, name: supplier.name }}
      allSuppliers={allSuppliers}
      documentos={documentos}
      orphanedFolioRows={orphanedFolioRows}
      anticipos={anticipos}
      saldoAFavor={saldoAFavor}
      cuentas={cuentas}
      hoy={todayDateInputValue()}
      totalPurchased={totalPurchased}
      totalPaid={totalPaid}
      balance={balance}
    />
  );
}
