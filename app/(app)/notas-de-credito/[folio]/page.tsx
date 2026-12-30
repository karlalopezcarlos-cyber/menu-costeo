import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { cargarBitacora } from "@/lib/notas-de-credito/bitacora";
import { creditoDeLaNota, costoQueDeshace } from "@/lib/notas-de-credito/credito";
import { formatNotaDeCreditoFolio } from "@/lib/notas-de-credito/folio";
import { formatPurchaseFolio } from "@/lib/purchases/folio";
import { formatMoney } from "@/lib/format";
import { UNIT_LABELS, type UnitValue } from "@/lib/units";
import { BorrarNota, SubirEvidencia } from "./AccionesDeNota";

function cantidadDe(item: {
  presentationLabel: string | null;
  presentationQty: unknown;
  presentationUnit: string | null;
}): string {
  if (item.presentationLabel) return item.presentationLabel;
  if (item.presentationQty === null || !item.presentationUnit) return "—";
  const qty = Number(item.presentationQty);
  return `${qty.toLocaleString("es-MX", { maximumFractionDigits: 3 })} ${UNIT_LABELS[item.presentationUnit as UnitValue]}`;
}

export default async function NotaDeCreditoPage({
  params,
}: {
  params: Promise<{ folio: string }>;
}) {
  const user = await requireSucursalContext();
  const { folio: folioRaw } = await params;
  const folio = Number(folioRaw);
  if (!Number.isInteger(folio) || folio <= 0) notFound();

  const nota = await prisma.notaDeCredito.findFirst({
    where: { folio, organizationId: user.organizationId, sucursalId: user.sucursalId },
    select: {
      id: true,
      folio: true,
      tipo: true,
      date: true,
      invoiceFolio: true,
      purchaseFolio: true,
      comment: true,
      createdAt: true,
      createdBy: { select: { name: true, email: true } },
      supplier: { select: { name: true } },
      ingreso: { select: { amount: true, account: { select: { name: true, last4: true } } } },
      documents: {
        orderBy: { uploadedAt: "asc" },
        select: { id: true, fileName: true, mimeType: true, size: true },
      },
      items: {
        orderBy: { sortOrder: "asc" },
        select: {
          id: true,
          presentationLabel: true,
          presentationQty: true,
          presentationUnit: true,
          amount: true,
          ivaRate: true,
          iepsRate: true,
          comment: true,
          product: { select: { name: true } },
          warehouse: { select: { name: true } },
        },
      },
    },
  });
  if (!nota) notFound();

  const bitacora = await cargarBitacora(nota.id);
  const credito = creditoDeLaNota(nota.items);
  const sinImpuesto = costoQueDeshace(nota.items);
  const etiqueta = formatNotaDeCreditoFolio(nota.folio);
  const esDevolucion = nota.tipo === "DEVOLUCION";

  return (
    <div className="max-w-5xl space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link
            href="/notas-de-credito"
            className="text-sm text-neutral-500 underline underline-offset-2"
          >
            ← Notas de credito
          </Link>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-neutral-900">
            {etiqueta}
          </h1>
          <p className="mt-1 text-sm text-neutral-500">
            {esDevolucion ? "Devolucion de mercancia" : "Descuento sobre la factura"} ·{" "}
            {nota.supplier?.name ?? "Sin proveedor"} ·{" "}
            {nota.date.toLocaleDateString("es-MX", { timeZone: "UTC" })}
          </p>
        </div>
        <BorrarNota folio={nota.folio} etiqueta={etiqueta} />
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: "Le baja a lo que le debes", valor: formatMoney(credito) },
          { label: "Sin impuesto", valor: formatMoney(sinImpuesto) },
          {
            label: "Compra que acredita",
            valor:
              nota.purchaseFolio === null
                ? "Saldo a favor"
                : formatPurchaseFolio(nota.purchaseFolio),
          },
          { label: "Folio del papel", valor: nota.invoiceFolio ?? "—" },
        ].map((dato) => (
          <div
            key={dato.label}
            className="rounded-xl border border-neutral-200 bg-white p-4 shadow-sm"
          >
            <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-500">
              {dato.label}
            </p>
            <p className="mt-1 text-lg font-semibold text-neutral-900">{dato.valor}</p>
          </div>
        ))}
      </div>

      {/* Que hizo esta nota, dicho en una linea. Es lo primero que alguien pregunta cuando la
          abre seis meses despues. */}
      <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-4 text-sm text-neutral-600">
        {esDevolucion
          ? "La mercancia de abajo salio del inventario y dejo de deberse."
          : "No volvio mercancia: el inventario no se toco, solo bajo lo que se le debe."}{" "}
        {nota.ingreso
          ? `El proveedor regreso ${formatMoney(Number(nota.ingreso.amount))} a ${nota.ingreso.account.name}${nota.ingreso.account.last4 ? ` ····${nota.ingreso.account.last4}` : ""}.`
          : "El dinero se quedo a cuenta del proveedor: no se movio nada de la caja."}
        {nota.comment && <span className="block mt-1 text-neutral-500">{nota.comment}</span>}
      </div>

      <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white shadow-sm">
        <table className="w-full text-sm">
          <thead className="border-b border-neutral-200 bg-neutral-50 text-left text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-500">
            <tr>
              <th className="px-4 py-3">Producto</th>
              {esDevolucion && <th className="px-4 py-3">Almacen</th>}
              {esDevolucion && <th className="px-4 py-3">Cantidad</th>}
              <th className="px-4 py-3 text-right">Sin IVA</th>
              <th className="px-4 py-3 text-right">IVA</th>
              <th className="px-4 py-3 text-right">IEPS</th>
              <th className="px-4 py-3 text-right">Credito</th>
              <th className="px-4 py-3">Comentario</th>
            </tr>
          </thead>
          <tbody>
            {nota.items.map((item) => (
              <tr key={item.id} className="border-t border-neutral-100">
                <td className="px-4 py-3 text-neutral-900">
                  {item.product?.name ?? (
                    <span className="text-neutral-400">Descuento sobre la factura</span>
                  )}
                </td>
                {esDevolucion && (
                  <td className="px-4 py-3 text-neutral-500">{item.warehouse?.name ?? "—"}</td>
                )}
                {esDevolucion && (
                  <td className="whitespace-nowrap px-4 py-3 text-neutral-700">
                    {cantidadDe(item)}
                  </td>
                )}
                <td className="whitespace-nowrap px-4 py-3 text-right text-neutral-700">
                  {formatMoney(Number(item.amount))}
                </td>
                <td className="whitespace-nowrap px-4 py-3 text-right text-neutral-500">
                  {Number(item.ivaRate)}%
                </td>
                <td className="whitespace-nowrap px-4 py-3 text-right text-neutral-500">
                  {Number(item.iepsRate)}%
                </td>
                <td className="whitespace-nowrap px-4 py-3 text-right font-medium text-neutral-900">
                  {formatMoney(creditoDeLaNota([item]))}
                </td>
                <td className="px-4 py-3 text-neutral-500">{item.comment ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <section className="space-y-3 rounded-xl border border-neutral-200 bg-white p-4 shadow-sm">
        <h2 className="text-sm font-semibold text-neutral-900">Evidencia</h2>
        {nota.documents.length === 0 ? (
          <p className="text-sm text-neutral-500">Sin papel archivado.</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {nota.documents.map((doc) => (
              <li key={doc.id}>
                <a
                  href={`/api/notas-de-credito/documento/${doc.id}`}
                  target="_blank"
                  rel="noreferrer"
                  className="text-neutral-700 underline underline-offset-2"
                >
                  {doc.fileName}
                </a>
                <span className="ml-2 text-xs text-neutral-400">
                  {(doc.size / 1024).toFixed(0)} KB
                </span>
              </li>
            ))}
          </ul>
        )}
        <SubirEvidencia folio={nota.folio} />
      </section>

      <section className="space-y-3 rounded-xl border border-neutral-200 bg-white p-4 shadow-sm">
        <h2 className="text-sm font-semibold text-neutral-900">Bitacora</h2>
        <ul className="space-y-2 text-sm">
          {bitacora.map((entrada) => (
            <li key={entrada.id} className="text-neutral-600">
              <span className="text-neutral-900">{entrada.quien}</span> · {entrada.mensaje}
              <span className="ml-1 text-xs text-neutral-400">
                {entrada.cuando.toLocaleString("es-MX")}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
