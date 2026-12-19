import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { desgloseDeRecibo, type DesgloseDeRecibo } from "./desglose";

export type ExpenseInvoiceFilters = {
  search: string;
  dateFrom: string;
  dateTo: string;
  supplier: string;
};

export type ExpenseInvoiceRow = {
  /** Identificador de la agrupacion; sirve de key en la tabla, no se muestra. */
  key: string;
  /** El folio del papel, o el concepto cuando el gasto se capturo sin folio. */
  label: string;
  /** Cierto cuando no hay folio y el renglon es un gasto suelto. */
  sinFolio: boolean;
  dateLabel: string;
  dateValue: number;
  supplierName: string | null;
  /** Los conceptos que trae ese papel, para reconocerlo sin tener que abrirlo. */
  conceptos: string[];
  lineCount: number;
  /** Los gastos que forman el papel; con esto se borra completo desde la lista. */
  expenseIds: string[];
  /** Monto sin IVA, IVA y lo que se pago: el mismo desglose que usa la captura. */
  desglose: DesgloseDeRecibo;
};

export type ExpenseSupplierTotal = {
  supplierName: string;
  invoiceCount: number;
  /** Suma de los montos sin IVA: lo que entra al Estado de Resultados. */
  total: number;
  /** Lo que se le pago a ese proveedor: monto mas IVA. */
  totalConImpuestos: number;
};

export type ExpenseInvoiceSummary = {
  rows: ExpenseInvoiceRow[];
  bySupplier: ExpenseSupplierTotal[];
  invoiceCount: number;
  total: number;
  desglose: DesgloseDeRecibo;
  /** Los proveedores que aparecen en gastos, para llenar el filtro. */
  supplierOptions: string[];
};

export function hasAnyExpenseInvoiceFilter(filters: ExpenseInvoiceFilters): boolean {
  return Boolean(filters.search.trim() || filters.dateFrom || filters.dateTo || filters.supplier);
}

const SIN_PROVEEDOR = "Sin proveedor";

function buildWhere(sucursalId: string, filters: ExpenseInvoiceFilters): Prisma.ExpenseWhereInput {
  const where: Prisma.ExpenseWhereInput = { sucursalId };

  const search = filters.search.trim();
  if (search) {
    where.OR = [
      { invoiceFolio: { contains: search, mode: "insensitive" } },
      { concept: { contains: search, mode: "insensitive" } },
      { supplier: { name: { contains: search, mode: "insensitive" } } },
    ];
  }

  // Mismo criterio UTC que el resto de la app: la fecha se guarda como medianoche UTC del dia
  // capturado, asi que el rango se construye en UTC o se corre un dia.
  if (filters.dateFrom || filters.dateTo) {
    where.date = {
      ...(filters.dateFrom ? { gte: new Date(`${filters.dateFrom}T00:00:00.000Z`) } : {}),
      ...(filters.dateTo ? { lte: new Date(`${filters.dateTo}T23:59:59.999Z`) } : {}),
    };
  }

  if (filters.supplier) {
    where.supplier = { name: filters.supplier };
  }

  return where;
}

/**
 * Los gastos juntados por papel, no por concepto.
 *
 * Un recibo trae varios conceptos --la factura 20172 de PROVEDOR EMERGENTE son cuatro-- y la
 * lista plana los muestra sueltos, asi que no hay forma de ver cuanto sumo ese papel ni cuantos
 * documentos entraron en el mes. Esta vista los junta.
 *
 * Se agrupa por proveedor + folio + fecha, y no solo por folio como en compras. Alla el folio
 * es el consecutivo que pone el sistema y es unico por compra; aqui es texto que escribe quien
 * captura, y se repite: "ACREEDORES DIVERSOS SP" aparece siete veces en JARDINES, en cinco
 * fechas distintas. Agrupar nada mas por folio volveria esos siete gastos un solo papel de
 * $9,612 que nunca existio.
 *
 * Un gasto sin folio no se junta con nadie: es su propio renglon, etiquetado con su concepto.
 */
export async function loadExpenseInvoices(
  sucursalId: string,
  filters: ExpenseInvoiceFilters,
): Promise<ExpenseInvoiceSummary> {
  const [gastos, todosLosProveedores] = await Promise.all([
    prisma.expense.findMany({
      where: buildWhere(sucursalId, filters),
      orderBy: [{ date: "desc" }, { createdAt: "desc" }],
      select: {
        id: true,
        date: true,
        concept: true,
        invoiceFolio: true,
        amount: true,
        ivaRate: true,
        supplier: { select: { name: true } },
      },
    }),
    // Las opciones del filtro salen de todos los gastos de la sucursal y no de los filtrados:
    // si salieran de los filtrados, elegir un proveedor dejaria la lista con esa sola opcion y
    // ya no habria forma de cambiar a otro.
    prisma.expense.findMany({
      where: { sucursalId, supplierId: { not: null } },
      distinct: ["supplierId"],
      select: { supplier: { select: { name: true } } },
    }),
  ]);

  const grupos = new Map<string, ExpenseInvoiceRow & { renglones: { amount: number; ivaRate: number }[] }>();

  for (const gasto of gastos) {
    const folio = (gasto.invoiceFolio ?? "").trim();
    const proveedor = gasto.supplier?.name ?? null;
    const fecha = gasto.date;
    const key = folio
      ? `${proveedor ?? ""}|${folio.toUpperCase()}|${fecha.toISOString().slice(0, 10)}`
      : `suelto:${gasto.id}`;

    const actual = grupos.get(key);
    if (actual) {
      actual.lineCount += 1;
      actual.expenseIds.push(gasto.id);
      if (!actual.conceptos.includes(gasto.concept)) actual.conceptos.push(gasto.concept);
      actual.renglones.push({ amount: Number(gasto.amount), ivaRate: Number(gasto.ivaRate) });
      continue;
    }

    grupos.set(key, {
      key,
      label: folio || gasto.concept,
      sinFolio: !folio,
      dateLabel: fecha.toLocaleDateString("es-MX", { timeZone: "UTC" }),
      dateValue: fecha.getTime(),
      supplierName: proveedor,
      conceptos: [gasto.concept],
      lineCount: 1,
      expenseIds: [gasto.id],
      desglose: { subtotal: 0, iva: 0, total: 0 },
      renglones: [{ amount: Number(gasto.amount), ivaRate: Number(gasto.ivaRate) }],
    });
  }

  const rows: ExpenseInvoiceRow[] = [...grupos.values()]
    .map(({ renglones, ...row }) => ({ ...row, desglose: desgloseDeRecibo(renglones) }))
    .sort((a, b) => b.dateValue - a.dateValue || a.label.localeCompare(b.label, "es"));

  const porProveedor = new Map<string, ExpenseSupplierTotal>();
  for (const row of rows) {
    const key = row.supplierName ?? SIN_PROVEEDOR;
    const actual =
      porProveedor.get(key) ?? { supplierName: key, invoiceCount: 0, total: 0, totalConImpuestos: 0 };
    actual.invoiceCount += 1;
    actual.total += row.desglose.subtotal;
    actual.totalConImpuestos += row.desglose.total;
    porProveedor.set(key, actual);
  }

  const desglose = rows.reduce(
    (acc, row) => ({
      subtotal: acc.subtotal + row.desglose.subtotal,
      iva: acc.iva + row.desglose.iva,
      total: acc.total + row.desglose.total,
    }),
    { subtotal: 0, iva: 0, total: 0 },
  );

  return {
    rows,
    bySupplier: [...porProveedor.values()].sort((a, b) => b.total - a.total),
    invoiceCount: rows.length,
    total: desglose.subtotal,
    desglose,
    supplierOptions: [
      ...new Set(
        todosLosProveedores
          .map((g) => g.supplier?.name)
          .filter((n): n is string => Boolean(n)),
      ),
    ].sort((a, b) => a.localeCompare(b, "es")),
  };
}
