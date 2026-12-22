import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { formatMoney } from "@/lib/format";
import { cargarPapelDeGasto } from "@/lib/gastos/papel";
import DatosDelPapel from "./DatosDelPapel";
import ConceptoDelPapel from "./ConceptoDelPapel";

/**
 * Un gasto abierto para corregirlo, igual que una compra en /purchases/[folio].
 *
 * Se entra por cualquiera de sus conceptos y se abre el papel completo: la factura 20172 de
 * PROVEDOR EMERGENTE son cuatro conceptos y los cuatro se corrigen aqui, porque la fecha, el
 * proveedor y el folio son del documento y no de cada renglon.
 */
export default async function PapelDeGastoPage({
  params,
}: {
  params: Promise<{ expenseId: string }>;
}) {
  const { expenseId } = await params;
  const user = await requireSucursalContext();

  const papel = await cargarPapelDeGasto(user.sucursalId, expenseId);
  if (!papel) notFound();

  const [suppliers, conceptos, tipos] = await Promise.all([
    // Se incluye el proveedor ya asignado aunque este inactivo: si no, el select perderia la
    // opcion elegida y guardar lo dejaria sin proveedor sin que nadie lo pidiera.
    prisma.supplier.findMany({
      where: {
        organizationId: user.organizationId,
        OR: [{ isActive: true }, ...(papel.supplierId ? [{ id: papel.supplierId }] : [])],
      },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    prisma.product.findMany({
      where: {
        organizationId: user.organizationId,
        archivedAt: null,
        category: { isExpense: true },
      },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        category: { select: { name: true } },
        expenseCategory: { select: { id: true, name: true } },
      },
    }),
    prisma.expenseCategory.findMany({
      where: { organizationId: user.organizationId },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: { id: true, name: true },
    }),
  ]);

  const volverHref = "/expenses?tab=facturas";
  const { desglose } = papel;

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <Link href={volverHref} className="text-sm text-neutral-500 hover:underline">
          ← Gastos
        </Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight text-neutral-900">
          {papel.sinFolio ? papel.label : `Factura ${papel.label}`}
        </h1>
        <p className="mt-1 text-sm text-neutral-500">
          {papel.supplierName ?? "Sin proveedor"} ·{" "}
          {papel.date.toLocaleDateString("es-MX", {
            timeZone: "UTC",
            day: "numeric",
            month: "long",
            year: "numeric",
          })}
          {papel.conceptos.length > 1 && <> · {papel.conceptos.length} conceptos</>}
        </p>
        <p className="mt-2 text-sm text-neutral-500">
          Monto: <b className="text-neutral-900">{formatMoney(desglose.subtotal)}</b>
          {desglose.iva !== 0 && (
            <>
              {" "}
              · IVA: {formatMoney(desglose.iva)} · A pagar:{" "}
              <b className="text-neutral-900">{formatMoney(desglose.total)}</b>
            </>
          )}
        </p>
        {desglose.iva !== 0 && (
          <p className="mt-1 text-xs text-neutral-400">
            Al Estado de Resultados entra el monto sin IVA: el impuesto es acreditable y no es
            costo del negocio. Lo que sale de la cuenta es el total.
          </p>
        )}
      </div>

      <DatosDelPapel
        expenseId={papel.expenseId}
        date={papel.dateInput}
        supplierId={papel.supplierId ?? ""}
        invoiceFolio={papel.invoiceFolio ?? ""}
        suppliers={suppliers}
        bloqueo={papel.bloqueo}
        paymentHref={papel.paymentHref}
      />

      <div className="space-y-3">
        {papel.conceptos.map((concepto) => (
          <ConceptoDelPapel
            key={concepto.id}
            expenseId={concepto.id}
            productId={concepto.productId}
            concept={concepto.concept}
            categoryId={concepto.categoryId}
            categoryName={concepto.categoryName}
            amount={concepto.amount}
            ivaRate={concepto.ivaRate}
            comment={concepto.comment}
            pago={
              concepto.pago
                ? {
                    accountName: concepto.pago.accountName,
                    amount: concepto.pago.amount,
                    conciliado: concepto.pago.conciliado,
                  }
                : null
            }
            capturadoPor={concepto.capturadoPor}
            capturadoEl={concepto.capturadoEl.toLocaleDateString("es-MX", {
              day: "numeric",
              month: "long",
              year: "numeric",
            })}
            conceptos={conceptos.map((c) => ({
              id: c.id,
              name: c.name,
              categoryName: c.category?.name ?? null,
              tipo: c.expenseCategory ? { id: c.expenseCategory.id, name: c.expenseCategory.name } : null,
            }))}
            tipos={tipos}
            bloqueado={papel.bloqueo !== null}
          />
        ))}
      </div>

      {!papel.bloqueo && (
        <p className="rounded-xl border border-neutral-200 bg-neutral-50 p-4 text-sm text-neutral-500">
          ¿Falta un concepto de este papel?{" "}
          <Link href="/expenses/new" className="font-medium text-brand-600 hover:underline">
            Registralo
          </Link>{" "}
          con la misma fecha, el mismo proveedor y el mismo folio, y se junta solo con esta
          factura.
        </p>
      )}

      {/* La cuenta con que se pago no se cambia aqui a proposito: eso es mover dinero de una
          cuenta a otra, y se hace desde Cuentas, que es donde queda la huella. */}
    </div>
  );
}
