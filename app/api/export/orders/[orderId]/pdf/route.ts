import { NextResponse } from "next/server";
import { requireSucursalContext } from "@/lib/tenant";
import { buildPurchaseOrderPdf } from "@/lib/pdf/export-purchase-order";
import { cargarDatosDeOrdenPdf } from "@/lib/orders/datos-para-pdf";

export async function GET(_request: Request, { params }: { params: Promise<{ orderId: string }> }) {
  const user = await requireSucursalContext();
  const { orderId } = await params;

  const orden = await cargarDatosDeOrdenPdf(orderId, user);
  if (!orden) {
    return new NextResponse("Pedido no encontrado", { status: 404 });
  }

  const buffer = await buildPurchaseOrderPdf(orden.datos);

  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="orden-compra-${orden.folioLabel}.pdf"`,
    },
  });
}
