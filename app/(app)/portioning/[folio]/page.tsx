import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { loadTransformationProducts, loadTransformationMezclas } from "@/lib/transformation-options";
import { formatPortioningFolio, parsePortioningFolio } from "@/lib/portioning/query";
import { cargarBitacora, momento } from "@/lib/portioning/bitacora";
import { revisarPeriodoAbierto } from "@/lib/cierres";
import { origenGuardado } from "@/lib/transformaciones/origen";
import TransformationForm from "../new/TransformationForm";
import { almacenesAlCapturar } from "@/lib/almacenes/captura";
import { almacenesVisibles } from "@/lib/almacenes/permiso";

const ETIQUETAS: Record<string, string> = {
  REGISTRADA: "Registro",
  EDITADA: "Correccion",
  BORRADA: "Borrado",
  RENDIMIENTO_APLICADO: "Rendimiento al catalogo",
};

export default async function TransformationDetailPage({
  params,
}: {
  params: Promise<{ folio: string }>;
}) {
  const { folio: folioParam } = await params;
  const user = await requireSucursalContext();
  const visibles = almacenesVisibles(user);

  const folio = parsePortioningFolio(folioParam);
  if (!folio) notFound();

  const entry = await prisma.portioningEntry.findFirst({
    where: { organizationId: user.organizationId, sucursalId: user.sucursalId, folio },
    include: {
      outputs: { orderBy: { sortOrder: "asc" } },
      createdBy: { select: { name: true, email: true } },
    },
  });
  if (!entry) notFound();

  const [products, mezclas, templates, bitacora, cerrado, { almacenes }] = await Promise.all([
    loadTransformationProducts(user.organizationId, user.sucursalId),
    loadTransformationMezclas(user.organizationId, user.sucursalId),
    prisma.transformationTemplate.findMany({
      where: { organizationId: user.organizationId },
      orderBy: { name: "asc" },
      include: { outputs: { orderBy: { sortOrder: "asc" } } },
    }),
    cargarBitacora(user.organizationId, folio, entry),
    revisarPeriodoAbierto(user.sucursalId, entry.date, "Esta transformacion"),
    almacenesAlCapturar(user.organizationId, user.sucursalId, undefined, visibles),
  ]);

  const folioLabel = formatPortioningFolio(entry.folio);

  // Las transformaciones viejas guardaban la salida como receta y no como producto: esa
  // captura no cabe en esta pantalla, y abrirla para corregir la perderia en silencio.
  const salidas = entry.outputs.flatMap((o) =>
    o.productId && o.qty !== null
      ? [
          {
            productId: o.productId,
            qty: o.qty.toString(),
            ref: o.refQtyPerUnit ? o.refQtyPerUnit.toString() : "",
          },
        ]
      : [],
  );
  const esDeLasViejas = salidas.length !== entry.outputs.length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-neutral-200 pb-5">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-brand-500">Operacion</p>
          <h1 className="mt-1.5 text-2xl font-semibold tracking-tight text-neutral-900">
            {folioLabel}
          </h1>
          <p className="mt-1 max-w-3xl text-sm text-neutral-500">
            Corrige lo que entro, lo que salio o la fecha. Al guardar se recalcula el costo de
            cada producto que sale de aqui, y queda anotado quien lo movio.
          </p>
        </div>
        <Link
          href="/portioning"
          className="text-sm font-medium text-neutral-500 transition-colors hover:text-brand-600"
        >
          Volver
        </Link>
      </div>

      {esDeLasViejas ? (
        <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-700">
          Esta transformacion es de las viejas, cuando lo que salia se guardaba como receta en
          vez de como producto. No se puede corregir desde aqui sin perder lo que tiene
          capturado. Si el dato esta mal, borrala y vuelve a capturarla.
        </p>
      ) : cerrado ? (
        <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-700">
          {cerrado}
        </p>
      ) : (
        <TransformationForm
          almacenes={almacenes}
          products={products}
          mezclas={mezclas}
          templates={templates.map((t) => ({
            id: t.id,
            name: t.name,
            origen: origenGuardado(t),
            outputs: t.outputs.map((o) => ({
              productId: o.productId,
              refQtyPerUnit: o.refQtyPerUnit ? o.refQtyPerUnit.toString() : "",
            })),
          }))}
          corregir={{
            entryId: entry.id,
            folioLabel,
            date: entry.date.toISOString().slice(0, 10),
            origen: origenGuardado(entry),
            initialQty: entry.initialQty.toString(),
            comment: entry.comment ?? "",
            warehouseId: entry.warehouseId,
            outputs: salidas,
          }}
        />
      )}

      <div className="rounded-xl border border-neutral-200 bg-white p-5 shadow-sm">
        <h2 className="text-sm font-medium text-neutral-700">Quien le movio</h2>
        {bitacora.reconstruida && (
          <p className="mt-1 text-xs text-neutral-500">
            Esta transformacion es anterior a la bitacora, asi que aqui solo se ve quien la
            capturo. De aqui en adelante queda registrada cada correccion.
          </p>
        )}
        <ul className="mt-3 space-y-2">
          {bitacora.entradas.length === 0 && (
            <li className="text-sm text-neutral-400">Sin movimientos registrados.</li>
          )}
          {bitacora.entradas.map((entrada) => (
            <li key={entrada.id} className="border-t border-neutral-100 pt-2 text-sm first:border-0 first:pt-0">
              <p className="text-neutral-700">{entrada.mensaje}</p>
              <p className="text-xs text-neutral-500">
                {ETIQUETAS[entrada.tipo] ?? entrada.tipo} · {entrada.quien} · {momento(entrada.cuando)}
              </p>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
