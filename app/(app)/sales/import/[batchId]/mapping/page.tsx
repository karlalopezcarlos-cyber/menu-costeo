import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { processImportBatch } from "../../actions";
import MapeoDeColumnas from "./MapeoDeColumnas";

export default async function ImportMappingPage({
  params,
}: {
  params: Promise<{ batchId: string }>;
}) {
  const { batchId } = await params;
  const user = await requireSucursalContext();

  const batch = await prisma.importBatch.findFirst({
    where: { id: batchId, sucursalId: user.sucursalId },
  });
  if (!batch) notFound();

  const headers = batch.headers as string[];
  const rawRows = batch.rawRows as string[][];
  const preview = rawRows.slice(0, 8);

  const processImportBatchWithId = processImportBatch.bind(null, batch.id);

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight text-neutral-900">Mapear columnas</h1>
      <p className="text-sm text-neutral-500">
        Archivo: {batch.fileName} - {rawRows.length} filas detectadas. Indica que columna
        corresponde a cada dato.
      </p>

      <MapeoDeColumnas accion={processImportBatchWithId} headers={headers} filas={rawRows.length} />

      <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white shadow-sm">
        <table className="w-full text-sm">
          <thead className="border-b border-neutral-200 bg-neutral-50 text-left text-neutral-500">
            <tr>
              {headers.map((h) => (
                <th key={h} className="whitespace-nowrap px-3 py-2 font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {preview.map((row, i) => (
              <tr key={i} className="border-t border-neutral-100 transition-colors hover:bg-neutral-50">
                {headers.map((_, colIdx) => (
                  <td key={colIdx} className="whitespace-nowrap px-3 py-2 text-neutral-600">
                    {row[colIdx] ?? ""}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
