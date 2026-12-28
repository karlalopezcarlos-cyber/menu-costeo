import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";

/**
 * Entrega la evidencia de una bonificacion: el PDF del papel, o la foto de la nota.
 *
 * Se sirve por aqui y no como un `data:` dentro de la pagina porque un PDF escaneado pesa
 * megas: la pagina de la bonificacion abriria lenta aunque nadie quiera ver el papel. Misma
 * razon que en el documento de una compra.
 *
 * Va por id del documento y no por folio porque una evidencia puede ser mas de una hoja, y
 * entonces hay varias por folio. El id se valida contra la organizacion Y la sucursal: el papel
 * se mira donde se capturo la bonificacion.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ documentId: string }> },
) {
  const user = await requireSucursalContext();
  const { documentId } = await params;

  const documento = await prisma.bonificacionDocument.findFirst({
    where: { id: documentId, organizationId: user.organizationId, sucursalId: user.sucursalId },
    select: { mimeType: true, nombre: true, contenido: true, folio: true },
  });
  if (!documento) return new NextResponse("No encontrado", { status: 404 });

  const extension = documento.mimeType === "application/pdf" ? "pdf" : "jpg";
  const nombre = documento.nombre ?? `bonificacion-${documento.folio}.${extension}`;

  return new NextResponse(new Uint8Array(documento.contenido), {
    headers: {
      "Content-Type": documento.mimeType,
      // Inline: tanto el PDF como la foto se MIRAN. Es evidencia, y lo que se quiere es abrirla y
      // compararla contra lo capturado, no bajarla a la carpeta de descargas para abrirla aparte.
      "Content-Disposition": `inline; filename="${encodeURIComponent(nombre)}"`,
      "Cache-Control": "private, max-age=300",
    },
  });
}
