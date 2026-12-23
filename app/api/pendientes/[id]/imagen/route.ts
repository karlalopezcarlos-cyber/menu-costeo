import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";

/**
 * La captura de un pendiente.
 *
 * Se sirve por aqui y no dentro de la pagina porque una captura de pantalla pesa megas: el
 * panel abriria lento aunque nadie quiera ver la imagen. Mismo camino que la foto de una nota
 * de compra (app/api/purchases/[folio]/documento).
 *
 * El candado es el `participantes: { some: { userId } }` de abajo, y es todo el asunto de
 * privacidad de esta funcion: saber el id de un pendiente ajeno no sirve de nada, ni siendo
 * dueno del negocio.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireSucursalContext();
  const { id } = await params;

  const pendiente = await prisma.pendiente.findFirst({
    where: { id, participantes: { some: { userId: user.id } } },
    select: { imagen: true, imagenMime: true, imagenNombre: true },
  });
  if (!pendiente?.imagen || !pendiente.imagenMime) {
    return new NextResponse("No encontrado", { status: 404 });
  }

  return new NextResponse(new Uint8Array(pendiente.imagen), {
    headers: {
      "Content-Type": pendiente.imagenMime,
      "Content-Disposition": `inline; filename="${encodeURIComponent(pendiente.imagenNombre ?? "captura.png")}"`,
      // Privada: es de una persona, no de la sucursal. Que no se quede en ninguna cache de
      // por medio.
      "Cache-Control": "private, max-age=300",
    },
  });
}
