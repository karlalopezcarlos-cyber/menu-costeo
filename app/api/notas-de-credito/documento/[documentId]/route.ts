import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";

/**
 * Entrega la evidencia de una nota de credito: el PDF del papel, o la foto.
 *
 * Se sirve por aqui y no como un `data:` dentro de la pagina porque un PDF escaneado pesa megas:
 * la pagina de la nota abriria lenta aunque nadie quiera ver el papel. Misma razon que en el
 * documento de una compra.
 *
 * Va por id del documento y no por folio porque una evidencia puede ser mas de una hoja. El id
 * se valida contra la organizacion Y la sucursal donde se capturo la nota: el papel se mira
 * donde se capturo.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ documentId: string }> },
) {
  const user = await requireSucursalContext();
  const { documentId } = await params;

  const documento = await prisma.notaDeCreditoDocument.findFirst({
    where: {
      id: documentId,
      nota: { organizationId: user.organizationId, sucursalId: user.sucursalId },
    },
    select: { mimeType: true, fileName: true, data: true, nota: { select: { folio: true } } },
  });
  if (!documento) return new NextResponse("No encontrado", { status: 404 });

  const extension = documento.mimeType === "application/pdf" ? "pdf" : "jpg";
  const nombre = documento.fileName || `nota-de-credito-${documento.nota.folio}.${extension}`;

  return new NextResponse(new Uint8Array(documento.data), {
    headers: {
      "Content-Type": documento.mimeType,
      // Inline: tanto el PDF como la foto se MIRAN. Es evidencia, y lo que se quiere es abrirla y
      // compararla contra lo capturado, no bajarla a la carpeta de descargas para abrirla aparte.
      "Content-Disposition": `inline; filename="${encodeURIComponent(nombre)}"`,
      "Cache-Control": "private, max-age=300",
    },
  });
}
