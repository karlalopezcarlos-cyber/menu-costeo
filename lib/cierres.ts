import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";

/**
 * El cierre de periodo: hasta que dia se congelan las cifras de una sucursal.
 *
 * Por que existe. Los reportes de la app no guardan nada: el Estado de Resultados, las
 * existencias y el kardex se calculan al momento con los datos que hay. Eso es lo correcto
 * mientras el periodo sigue vivo, pero significa que capturar hoy una compra con fecha del 1 de
 * diciembre cambia el costo de ventas de un periodo que ya se leyo, se imprimio y se discutio.
 * El candado no congela el reporte: impide que entren datos nuevos a un periodo ya cerrado, que
 * es la unica forma de que el reporte no cambie.
 *
 * Es por sucursal a proposito. El reporte es de una sucursal y corre de conteo a conteo, no por
 * mes de calendario, asi que cada una cierra cuando termina su propio conteo.
 *
 * La fecha guardada es el ULTIMO dia cerrado: una captura con esa misma fecha se rechaza y la
 * del dia siguiente pasa. Se eligio asi porque es como se dice en voz alta ("ya cerre hasta el
 * 15") y porque calza con el periodo del reporte, que abre el dia DESPUES del conteo inicial.
 */

/** Todas las fechas de dia de la app viven a medianoche UTC; comparar en ese mismo plano. */
function aDiaUTC(fecha: Date | string): Date {
  if (typeof fecha === "string") return new Date(`${fecha.slice(0, 10)}T00:00:00.000Z`);
  return new Date(
    Date.UTC(fecha.getUTCFullYear(), fecha.getUTCMonth(), fecha.getUTCDate(), 0, 0, 0, 0),
  );
}

/** Como se lee una fecha de dia en pantalla, igual que en el resto de los reportes. */
export function diaLegible(fecha: Date): string {
  return fecha.toLocaleDateString("es-MX", { timeZone: "UTC" });
}

/**
 * Si esa fecha cae dentro de lo ya cerrado. Pura, para poder probarla sin base de datos.
 *
 * Sin candado no hay nada cerrado: una sucursal que nunca ha cerrado se comporta igual que
 * antes de que esta funcion existiera.
 */
export function caeEnPeriodoCerrado(fecha: Date | string, candado: Date | null): boolean {
  if (!candado) return false;
  return aDiaUTC(fecha).getTime() <= aDiaUTC(candado).getTime();
}

type ClientePrisma = Prisma.TransactionClient | typeof prisma;

/**
 * Hasta que dia esta cerrada esta sucursal, o null si no tiene candado.
 *
 * Es la fecha MAS ALTA entre los cierres no reabiertos. Reabrir el cierre de noviembre cuando
 * seguia vivo el de octubre deja el candado en octubre, no lo quita: reabrir un mes no puede
 * abrir todo el historial de un jalon.
 */
export async function candadoDeSucursal(
  sucursalId: string,
  cliente: ClientePrisma = prisma,
): Promise<Date | null> {
  const vigente = await cliente.cierreDePeriodo.findFirst({
    where: { sucursalId, reabiertoEn: null },
    orderBy: { hasta: "desc" },
    select: { hasta: true },
  });
  return vigente?.hasta ?? null;
}

/** Los candados de varias sucursales de un jalon, para las pantallas que las listan juntas. */
export async function candadosDeSucursales(
  sucursalIds: string[],
  cliente: ClientePrisma = prisma,
): Promise<Map<string, Date>> {
  if (sucursalIds.length === 0) return new Map();
  const cierres = await cliente.cierreDePeriodo.findMany({
    where: { sucursalId: { in: sucursalIds }, reabiertoEn: null },
    orderBy: { hasta: "desc" },
    select: { sucursalId: true, hasta: true },
  });
  const porSucursal = new Map<string, Date>();
  // Vienen de mayor a menor, asi que el primero de cada sucursal ya es su candado.
  for (const c of cierres) if (!porSucursal.has(c.sucursalId)) porSucursal.set(c.sucursalId, c.hasta);
  return porSucursal;
}

/** El mensaje que lee quien intenta capturar en un periodo cerrado. */
export function mensajeDePeriodoCerrado(queEs: string, fecha: Date | string, candado: Date): string {
  return (
    `${queEs} tiene fecha del ${diaLegible(aDiaUTC(fecha))}, y esta sucursal ya cerro hasta el ` +
    `${diaLegible(candado)}. Para capturarlo hay que reabrir el periodo desde el Panel, o ` +
    `ponerle una fecha posterior al cierre.`
  );
}

/**
 * Revienta si alguna de esas fechas cae en un periodo cerrado. Es el candado, y se llama desde
 * cada accion que guarda, cambia o borra algo fechado.
 *
 * Revienta en vez de devolver un error para que agregarlo a una accion sea una sola linea y no
 * se pueda olvidar el `if`. Las acciones de la app ya atrapan el Error y lo muestran. Donde la
 * accion devuelve `{ error }` en vez de lanzar, se usa `revisarPeriodoAbierto`.
 *
 * Acepta una fecha o muchas: una compra de treinta renglones o una importacion de ventas
 * consulta el candado UNA vez, no treinta. De las que chocan se reporta la mas vieja, que es la
 * que le dice a quien captura donde esta el problema.
 *
 * `queEs` es como se nombra la cosa en el mensaje: "La compra", "El gasto", "Este conteo".
 */
export async function exigirPeriodoAbierto(
  sucursalId: string,
  fechas: (Date | string) | (Date | string)[],
  queEs: string,
  cliente: ClientePrisma = prisma,
): Promise<void> {
  const problema = await revisarPeriodoAbierto(sucursalId, fechas, queEs, cliente);
  if (problema) throw new Error(problema);
}

/**
 * La version que no revienta: devuelve el mensaje, o null si el periodo esta abierto.
 *
 * Varias acciones de borrado no lanzan errores sino que devuelven `{ error }` para que la
 * pantalla lo pinte sin recargar. Ahi se usa esta.
 */
export async function revisarPeriodoAbierto(
  sucursalId: string,
  fechas: (Date | string) | (Date | string)[],
  queEs: string,
  cliente: ClientePrisma = prisma,
): Promise<string | null> {
  const lista = Array.isArray(fechas) ? fechas : [fechas];
  if (lista.length === 0) return null;
  const candado = await candadoDeSucursal(sucursalId, cliente);
  if (!candado) return null;
  const chocan = lista.filter((f) => caeEnPeriodoCerrado(f, candado)).map(aDiaUTC);
  if (chocan.length === 0) return null;
  const masVieja = chocan.reduce((a, b) => (a.getTime() <= b.getTime() ? a : b));
  return mensajeDePeriodoCerrado(queEs, masVieja, candado);
}
