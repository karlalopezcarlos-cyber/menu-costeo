"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { parseWorkbook } from "@/lib/excel/parse-sales-import";
import { processBatchRows, destinoAlTerminarCarga } from "@/lib/import-processing";

export async function createImportBatch(formData: FormData) {
  const user = await requireSucursalContext();

  const file = formData.get("file");

  if (!(file instanceof File) || file.size === 0) throw new Error("Selecciona un archivo .xlsx.");

  const buffer = Buffer.from(await file.arrayBuffer());
  const { headers, rows } = await parseWorkbook(buffer);

  if (headers.length === 0) throw new Error("No se pudo leer el archivo. Verifica que sea un .xlsx valido.");

  const batch = await prisma.importBatch.create({
    data: {
      organizationId: user.organizationId,
      sucursalId: user.sucursalId,
      fileName: file.name,
      headers,
      rawRows: rows,
      uploadedByUserId: user.id,
    },
  });

  redirect(`/sales/import/${batch.id}/mapping`);
}

export async function processImportBatch(
  batchId: string,
  _prev: { error?: string } | undefined,
  formData: FormData,
): Promise<{ error?: string }> {
  const user = await requireSucursalContext();

  // La fecha puede venir en una columna o ser una sola para todo el archivo.
  const modoFecha = String(formData.get("modoFecha") ?? "columna");
  const dateHeader = String(formData.get("dateHeader") ?? "");
  const fechaFijaRaw = String(formData.get("fechaFija") ?? "").trim();
  let fechaFija: Date | null = null;
  if (modoFecha === "fija") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fechaFijaRaw)) {
      return { error: "Elige el dia al que pertenece el archivo." };
    }
    fechaFija = new Date(`${fechaFijaRaw}T00:00:00.000Z`);
  }
  const nameHeader = String(formData.get("nameHeader") ?? "");
  const qtyHeader = String(formData.get("qtyHeader") ?? "");
  const priceHeader = String(formData.get("priceHeader") ?? "");

  const batch = await prisma.importBatch.findFirst({
    where: { id: batchId, sucursalId: user.sucursalId },
  });
  if (!batch) return { error: "Lote de importacion no encontrado." };

  const headers = batch.headers as string[];
  const rawRows = batch.rawRows as string[][];

  const { rowsMatched, rowsPending, error } = await processBatchRows(
    user.organizationId,
    user.sucursalId,
    batch.id,
    headers,
    rawRows,
    { dateHeader, fechaFija, nameHeader, qtyHeader, priceHeader },
  );
  // El archivo pisa un periodo cerrado: no se guardo nada y se le dice por que.
  if (error) return { error };

  await prisma.importBatch.update({
    where: { id: batch.id },
    data: {
      status: "PROCESSED",
      // Se guarda con que criterio se leyo: si la fecha no vino del archivo, queda escrito
      // cual se uso y de donde salio.
      columnMapping: fechaFija
        ? { fechaFija: fechaFijaRaw, nameHeader, qtyHeader, priceHeader }
        : { dateHeader, nameHeader, qtyHeader, priceHeader },
      rowsTotal: rawRows.length,
      rowsMatched,
      rowsPending,
    },
  });

  revalidatePath("/sales");
  revalidatePath("/menu-engineering");

  if (rowsPending > 0) {
    redirect(`/sales/import/${batch.id}/review`);
  }
  redirect(await destinoAlTerminarCarga(batch.id));
}
