import { NextRequest, NextResponse } from "next/server";
import { requireSucursalContext } from "@/lib/tenant";
import { hasPanelAccess } from "@/lib/permissions";
import { computeFlujoDeEfectivo, cuentasParaElFlujo, hoyEnClave, primeroDelMes } from "@/lib/flujo-de-efectivo";
import { buildFlujoDeEfectivoWorkbook } from "@/lib/excel/export-flujo-de-efectivo";

function esClave(valor: string | null): valor is string {
  return typeof valor === "string" && /^\d{4}-\d{2}-\d{2}$/.test(valor);
}

export async function GET(request: NextRequest) {
  const user = await requireSucursalContext();

  // La puerta real es esta, no el boton: cualquiera puede escribir esta URL a mano, y entonces
  // lo unico que lo detiene es este if.
  if (!hasPanelAccess(user.role, user.allowedPanels, "CASH_FLOW")) {
    return NextResponse.json(
      { error: "No tienes permiso para ver el flujo de efectivo." },
      { status: 403 },
    );
  }

  const params = request.nextUrl.searchParams;
  const hastaCrudo = esClave(params.get("hasta")) ? params.get("hasta")! : hoyEnClave();
  const desdeCrudo = esClave(params.get("desde")) ? params.get("desde")! : primeroDelMes(hastaCrudo);
  const [desde, hasta] = desdeCrudo > hastaCrudo ? [hastaCrudo, desdeCrudo] : [desdeCrudo, hastaCrudo];

  // Los ids se validan contra las cuentas visibles aqui y otra vez dentro del calculo. Sin esto
  // bastaria escribir el id de una cuenta de otra sucursal en la URL para bajarse su dinero.
  const disponibles = await cuentasParaElFlujo(user.organizationId, user.sucursalId);
  const validas = new Set(disponibles.map((c) => c.id));
  const pedidas = params.getAll("cuenta").filter((id) => validas.has(id));
  const accountIds = pedidas.length > 0 ? pedidas : disponibles.filter((c) => c.activa).map((c) => c.id);

  const flujo = await computeFlujoDeEfectivo(
    user.organizationId,
    user.sucursalId,
    desde,
    hasta,
    accountIds,
  );
  const buffer = await buildFlujoDeEfectivoWorkbook(flujo);

  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="flujo-de-efectivo-${desde}_${hasta}.xlsx"`,
    },
  });
}
