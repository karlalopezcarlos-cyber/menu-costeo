"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { exigirPeriodoAbierto } from "@/lib/cierres";
import { leerEvidencia } from "@/lib/evidencia";
import { anotarEnBitacora } from "@/lib/notas-de-credito/bitacora";
import { formatNotaDeCreditoFolio } from "@/lib/notas-de-credito/folio";

async function laNota(folio: number) {
  const user = await requireSucursalContext();
  const nota = await prisma.notaDeCredito.findFirst({
    where: { folio, organizationId: user.organizationId, sucursalId: user.sucursalId },
    select: { id: true, date: true, supplier: { select: { name: true } } },
  });
  return { user, nota };
}

/**
 * Borrar una nota de credito.
 *
 * Se borra entera, no por renglones, y a proposito: una nota de credito es un papel del
 * proveedor. Media nota no existe, y dejar renglones sueltos de un documento que ya no cuadra
 * contra nada es peor que no tenerlo.
 *
 * La cascada se lleva los renglones, la evidencia y la bitacora. El ingreso --cuando el
 * proveedor regreso el dinero-- se borra a mano antes: su llave es SET NULL, asi que quedaria
 * un movimiento en la cuenta sin documento detras, que es justo lo que descuadra un arqueo.
 */
export async function borrarNotaDeCredito(
  _prevState: { error?: string } | undefined,
  formData: FormData,
): Promise<{ error?: string }> {
  let folio = 0;
  try {
    folio = Number(formData.get("folio"));
    if (!Number.isInteger(folio) || folio <= 0) throw new Error("Folio invalido.");

    const { user, nota } = await laNota(folio);
    if (!nota) throw new Error("Esa nota de credito ya no existe.");

    // El periodo del DOCUMENTO, no el de hoy: borrar una nota de un mes ya cerrado le movería el
    // costo y el saldo del proveedor a un reporte que ya se entrego.
    await exigirPeriodoAbierto(
      user.sucursalId,
      nota.date.toISOString().slice(0, 10),
      "La nota de credito",
    );

    await prisma.$transaction(async (tx) => {
      await tx.accountMovement.deleteMany({ where: { notaDeCreditoId: nota.id } });
      await tx.notaDeCredito.delete({ where: { id: nota.id } });
    });
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : "No se pudo borrar la nota de credito.",
    };
  }

  revalidatePath("/notas-de-credito");
  revalidatePath("/existencias");
  revalidatePath("/payments");
  redirect("/notas-de-credito");
}

/** Agregar otra hoja de evidencia a una nota ya registrada. */
export async function agregarEvidencia(
  _prevState: { error?: string } | undefined,
  formData: FormData,
): Promise<{ error?: string }> {
  const folio = Number(formData.get("folio"));
  try {
    if (!Number.isInteger(folio) || folio <= 0) throw new Error("Folio invalido.");

    const { user, nota } = await laNota(folio);
    if (!nota) throw new Error("Esa nota de credito ya no existe.");

    const evidencia = await leerEvidencia(formData.get("evidencia"));
    if (evidencia.error) throw new Error(evidencia.error);
    if (!evidencia.evidencia) throw new Error("Escoge el archivo.");

    await prisma.notaDeCreditoDocument.create({
      data: {
        notaId: nota.id,
        fileName: evidencia.evidencia.nombre ?? "evidencia",
        mimeType: evidencia.evidencia.mimeType,
        size: evidencia.evidencia.contenido.byteLength,
        data: evidencia.evidencia.contenido,
        uploadedById: user.id,
      },
    });

    // Suelta, fuera de transaccion: la evidencia ya quedo guardada y perder el renglon de
    // historial es menos grave que decir que no se subio cuando si se subio.
    await anotarEnBitacora(prisma, {
      notaId: nota.id,
      type: "DATOS_EDITADOS",
      message: `Agrego evidencia a ${formatNotaDeCreditoFolio(folio)}.`,
      createdByUserId: user.id,
    });
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo subir la evidencia." };
  }

  revalidatePath(`/notas-de-credito/${folio}`);
  return {};
}
