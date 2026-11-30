import { NextResponse, type NextRequest } from "next/server";
import { getToken } from "next-auth/jwt";
import { panelForPath, hasPanelAccess, panelDeInicio } from "@/lib/permissions";
import type { Panel } from "@/generated/prisma/client";

export default async function middleware(req: NextRequest) {
  const token = await getToken({ req, secret: process.env.AUTH_SECRET });
  if (!token) return NextResponse.next();

  const panel = panelForPath(req.nextUrl.pathname);
  if (!panel) return NextResponse.next();

  const role = String(token.role ?? "");
  const allowedPanels = (token.allowedPanels as Panel[] | undefined) ?? [];
  if (hasPanelAccess(role, allowedPanels, panel)) {
    return NextResponse.next();
  }

  // No se rebota al Panel: desde que el Panel se puede quitar, mandar ahi a quien no lo tiene
  // seria un ciclo cerrado. Se manda al primero que si tenga —que por construccion nunca es uno
  // que se le vaya a negar— y si no tiene ninguno, a la raiz, que es la unica pantalla que se lo
  // explica en vez de volverlo a rebotar.
  return NextResponse.redirect(new URL(panelDeInicio(role, allowedPanels) ?? "/", req.url));
}

export const config = {
  matcher: [
    "/dashboard/:path*",
    "/products/:path*",
    "/purchases/:path*",
    "/requisitions/:path*",
    "/waste/:path*",
    "/recipes/:path*",
    "/production/:path*",
    "/inventory/:path*",
    "/audit/:path*",
    "/orders/:path*",
    "/planning/:path*",
    "/store-orders/:path*",
    "/sales/:path*",
    "/menu-engineering/:path*",
    "/payments/:path*",
    "/accounts/:path*",
    "/settings/:path*",
  ],
};
