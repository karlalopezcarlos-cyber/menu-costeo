import type { CentroDeAlertas } from "./tipos";

/**
 * Que alertas ya vio quien usa la app, para que la campanita deje de insistir.
 *
 * Se guarda en el navegador y no en la base a proposito: no hay tabla que crear ni migracion
 * que aplicar, y lo que se pierde al cambiar de computadora es que la campanita ensene un
 * numero una vez de mas. Si algun dia hace falta que sea por persona y no por navegador, se
 * cambia esto por una tabla sin tocar nada de lo demas.
 *
 * La marca es por SUCURSAL: las alertas de JARDINES no son las de VILLASUR, y haber visto unas
 * no puede callar las otras.
 */

const PREFIJO = "fondo.alertas.vistas";

/** El aviso que manda la pantalla de alertas y que escucha la campanita. */
export const EVENTO_VISTAS = "fondo:alertas-vistas";

export type AvisoDeVistas = { sucursalId: string; claves: string[] };

function llave(sucursalId: string): string {
  return `${PREFIJO}.${sucursalId}`;
}

/**
 * Lo guardado, tal cual, sin convertir.
 *
 * Devuelve el texto crudo y no un Set porque de aqui bebe useSyncExternalStore, que compara
 * por identidad: un Set nuevo en cada lectura se veria como un cambio en cada render y la
 * campanita se repintaria sola para siempre. Una cadena igual es igual.
 */
export function leerVistasCrudo(sucursalId: string): string {
  if (typeof window === "undefined") return "";
  try {
    return window.localStorage.getItem(llave(sucursalId)) ?? "";
  } catch {
    // Un navegador con el almacenamiento bloqueado no es un error que valga contarle a nadie:
    // simplemente la campanita vuelve a ensenar el numero cada vez.
    return "";
  }
}

export function parsearVistas(crudo: string): Set<string> {
  if (!crudo) return new Set();
  try {
    const claves: unknown = JSON.parse(crudo);
    return new Set(Array.isArray(claves) ? claves.filter((c) => typeof c === "string") : []);
  } catch {
    return new Set();
  }
}

/** Avisa cuando cambia lo visto, aqui o en otra pestana de la misma persona. */
export function suscribirseAVistas(avisar: () => void): () => void {
  window.addEventListener(EVENTO_VISTAS, avisar);
  window.addEventListener("storage", avisar);
  return () => {
    window.removeEventListener(EVENTO_VISTAS, avisar);
    window.removeEventListener("storage", avisar);
  };
}

export function guardarVistas(sucursalId: string, claves: string[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(llave(sucursalId), JSON.stringify(claves));
  } catch {
    /* ver leerVistasCrudo */
  }
  window.dispatchEvent(
    new CustomEvent<AvisoDeVistas>(EVENTO_VISTAS, { detail: { sucursalId, claves } }),
  );
}

/** Las claves de las tarjetas que se pintan; es lo que de verdad se "ve" al abrir. */
export function clavesVisibles(centro: CentroDeAlertas): string[] {
  return centro.grupos.flatMap((g) => g.alertas.map((a) => a.clave));
}
