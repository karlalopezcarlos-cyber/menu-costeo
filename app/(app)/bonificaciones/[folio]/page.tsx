import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { almacenesAlCapturar } from "@/lib/almacenes/captura";
import { almacenesVisibles } from "@/lib/almacenes/permiso";
import { getSucursalProductCosts } from "@/lib/costing";
import {
  formatBonificacionFolio,
  parseBonificacionFolio,
} from "@/lib/bonificaciones/folio";
import { cargarBitacora } from "@/lib/bonificaciones/bitacora";
import { momento } from "@/lib/purchases/bitacora";
import { formatMoney } from "@/lib/format";
import { UNIT_LABELS, type UnitValue } from "@/lib/units";
import EncabezadoDeBonificacion from "./EncabezadoDeBonificacion";
import RenglonesDeBonificacion, { type RenglonGuardado } from "./RenglonesDeBonificacion";
import EvidenciaDeBonificacion from "./EvidenciaDeBonificacion";
import BorrarBonificacion from "./BorrarBonificacion";

export default async function BonificacionDetailPage({
  params,
}: {
  params: Promise<{ folio: string }>;
}) {
  const { folio: folioParam } = await params;
  const user = await requireSucursalContext();

  const folio = parseBonificacionFolio(folioParam);
  if (!folio) notFound();

  const visibles = almacenesVisibles(user);
  const [renglones, documentos, bitacora, { almacenes }] = await Promise.all([
    prisma.bonificacion.findMany({
      where: { sucursalId: user.sucursalId, folio },
      orderBy: { createdAt: "asc" },
      include: {
        product: { select: { id: true, name: true, baseUnit: true } },
        warehouse: { select: { id: true, name: true } },
      },
    }),
    // Aqui solo se pregunta que archivos hay: el contenido se sirve aparte, para no cargar megas
    // de PDF en una pagina que casi siempre se abre nomas a corregir una cantidad.
    prisma.bonificacionDocument.findMany({
      where: { organizationId: user.organizationId, sucursalId: user.sucursalId, folio },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        nombre: true,
        mimeType: true,
        createdAt: true,
        createdBy: { select: { name: true, email: true } },
      },
    }),
    cargarBitacora(user.organizationId, user.sucursalId, folio),
    almacenesAlCapturar(user.organizationId, user.sucursalId, undefined, visibles),
  ]);

  // Una bonificacion borrada sigue abriendo: sus renglones ya no estan pero la bitacora si, y es
  // justo la que hay que poder leer. Un 404 aqui escondería quien borro mercancia que nadie pago.
  if (renglones.length === 0 && bitacora.length === 0) notFound();

  const borrada = renglones.length === 0;
  const total = renglones.reduce((suma, r) => suma + Number(r.totalPrice), 0);
  const cabeza = renglones[0];

  const usados = [...new Set(renglones.map((r) => r.supplierId).filter((id): id is string => !!id))];
  const [suppliers, products] = await Promise.all([
    // Incluye los proveedores ya asignados aunque esten inactivos, para que el selector no se
    // quede sin la opcion ya elegida al abrir un registro viejo.
    prisma.supplier.findMany({
      where: {
        organizationId: user.organizationId,
        OR: [{ isActive: true }, { id: { in: usados } }],
      },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    borrada
      ? []
      : prisma.product.findMany({
          where: {
            organizationId: user.organizationId,
            archivedAt: null,
            isProcessed: false,
            OR: [{ categoryId: null }, { category: { isExpense: false } }],
          },
          orderBy: { name: "asc" },
          select: {
            id: true,
            name: true,
            baseUnit: true,
            category: { select: { name: true } },
          },
        }),
  ]);

  const costos = await getSucursalProductCosts(
    user.sucursalId,
    products.map((p) => p.id),
  );
  const ultimoCosto: Record<string, string> = {};
  for (const [productId, costo] of costos) ultimoCosto[productId] = costo.toString();

  const guardados: RenglonGuardado[] = renglones.map((r) => ({
    id: r.id,
    productName: r.product.name,
    baseUnit: r.product.baseUnit as UnitValue,
    unitLabel: UNIT_LABELS[r.product.baseUnit as UnitValue],
    warehouseId: r.warehouse?.id ?? "",
    warehouseName: r.warehouse?.name ?? "",
    presentationLabel: r.presentationLabel,
    presentationQty: r.presentationQty.toString(),
    unitCost: r.computedUnitCost.toString(),
    total: Number(r.totalPrice),
    comment: r.comment ?? "",
  }));

  return (
    <div className="max-w-5xl space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href="/bonificaciones" className="text-sm text-neutral-500 hover:underline">
            ← Bonificaciones
          </Link>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-neutral-900">
            {formatBonificacionFolio(folio)}
            {borrada && (
              <span className="ml-2 rounded bg-red-100 px-2 py-0.5 align-middle text-xs font-medium text-red-700">
                Borrada
              </span>
            )}
          </h1>
          {!borrada && (
            <p className="mt-1 text-sm text-neutral-500">
              {renglones.length} {renglones.length === 1 ? "producto" : "productos"} ·{" "}
              <strong className="font-medium text-neutral-700">{formatMoney(total)}</strong> de
              mercancia regalada
            </p>
          )}
        </div>
        {!borrada && <BorrarBonificacion folio={folio} cuantos={renglones.length} total={total} />}
      </div>

      {borrada ? (
        <p className="rounded-xl border border-neutral-200 bg-white p-4 text-sm text-neutral-600 shadow-sm">
          Esta bonificacion se borro: sus renglones ya no existen y esa mercancia dejo de sumar al
          inventario. Abajo queda quien la registro y quien la borro.
        </p>
      ) : (
        <>
          <EncabezadoDeBonificacion
            folio={folio}
            date={cabeza.date.toISOString().slice(0, 10)}
            supplierId={cabeza.supplierId ?? ""}
            invoiceFolio={cabeza.invoiceFolio ?? ""}
            suppliers={suppliers}
          />

          <RenglonesDeBonificacion
            folio={folio}
            renglones={guardados}
            almacenes={almacenes}
            ultimoCosto={ultimoCosto}
            products={products.map((p) => ({
              id: p.id,
              name: p.name,
              baseUnit: p.baseUnit as UnitValue,
              categoryName: p.category?.name ?? null,
            }))}
          />
        </>
      )}

      <EvidenciaDeBonificacion
        folio={folio}
        puedeSubir={!borrada}
        documentos={documentos.map((d) => ({
          id: d.id,
          nombre: d.nombre ?? (d.mimeType === "application/pdf" ? "Documento PDF" : "Foto"),
          esPdf: d.mimeType === "application/pdf",
          cuando: momento(d.createdAt),
          quien: d.createdBy?.name?.trim() || d.createdBy?.email || "",
        }))}
      />

      <section className="space-y-2">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-neutral-500">
          Bitacora
        </h2>
        <ul className="divide-y divide-neutral-100 rounded-xl border border-neutral-200 bg-white shadow-sm">
          {bitacora.length === 0 && (
            <li className="px-4 py-3 text-sm text-neutral-400">Sin movimientos registrados.</li>
          )}
          {bitacora.map((entrada) => (
            <li key={entrada.id} className="px-4 py-3 text-sm">
              <p className="text-neutral-700">{entrada.mensaje}</p>
              <p className="mt-0.5 text-xs text-neutral-400">
                {entrada.quien} · {momento(entrada.cuando)}
              </p>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
