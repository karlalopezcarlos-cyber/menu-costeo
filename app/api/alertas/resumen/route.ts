import { NextResponse } from "next/server";
import { requireSucursalContext } from "@/lib/tenant";
import { hasPanelAccess } from "@/lib/permissions";
import { contarAcciones } from "@/lib/alertas/calcular";

/**
 * El numero de la campanita.
 *
 * Existe como endpoint y no como dato del layout por una razon medida: calcular la cobertura de
 * una sucursal tarda entre 2 y 5 segundos contra produccion. Si el layout lo esperara, TODAS
 * las pantallas de la app tardarian eso de mas. Asi la pagina pinta completa y la campanita
 * llega despues, sola.
 *
 * La puerta es este if, no esconder la campanita: quien no puede ver Inventario tampoco puede
 * saber por esta via cuanto producto hay ni cuanto vale.
 */
export async function GET() {
  const user = await requireSucursalContext();

  if (!hasPanelAccess(user.role, user.allowedPanels, "INVENTORY")) {
    return NextResponse.json({ acciones: 0 });
  }

  const acciones = await contarAcciones(user.organizationId, user.sucursalId);
  return NextResponse.json({ acciones });
}
