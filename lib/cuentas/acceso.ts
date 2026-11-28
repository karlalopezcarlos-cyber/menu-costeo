import { requireSucursalContext } from "@/lib/tenant";
import { hasPanelAccess } from "@/lib/permissions";

/**
 * Quien puede ver y mover dinero.
 *
 * El middleware ya tapa la pantalla de Cuentas, pero no basta: el deposito de la venta se
 * manda desde Ventas, y una accion de servidor que vive en otra ruta no pasa por ese filtro.
 * Aqui se vuelve a revisar el panel en cada accion, que es el unico lugar donde el permiso de
 * verdad se cumple.
 */
export async function requireCuentas() {
  const user = await requireSucursalContext();
  if (!hasPanelAccess(user.role, user.allowedPanels, "ACCOUNTS")) {
    throw new Error("Tu usuario no tiene acceso a Cuentas. Pideselo al dueno de la cuenta.");
  }
  return user;
}

/** Si este usuario puede ver Cuentas, para esconder lo que no va a poder usar. */
export function puedeVerCuentas(user: { role: string; allowedPanels: string[] }): boolean {
  return hasPanelAccess(user.role, user.allowedPanels as never, "ACCOUNTS");
}
