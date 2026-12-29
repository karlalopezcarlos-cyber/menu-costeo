import type { Cliente } from "@/lib/gente/sucursal";

/**
 * Quien esta en Fondo ahorita, para el "En linea" de FondoChat.
 *
 * Lo caro de un punto verde no es prenderlo, es APAGARLO: nadie avisa cuando cierra la pestania,
 * asi que la unica forma de que se apague solo es que cada quien de senial de vida seguido y que
 * el punto caduque. Eso, montado aparte, serian 25 personas preguntando cada pocos segundos todo
 * el dia, que es exactamente el trafico que dejo la base sin salida en diciembre.
 *
 * Aqui no se monta nada aparte. Fondo YA tiene dos relojes corriendo por persona:
 *   - el del menu, cada 15 s, preguntando si hay mensajes nuevos (con el chat cerrado);
 *   - el del panel, cada 2 s, refrescando la conversacion abierta.
 * La senial de vida viaja pegada a esos. Cero peticiones nuevas.
 *
 * Y la escritura tampoco se paga cada vez: `marcarVisto` manda UNA sentencia que trae su propio
 * filtro de antiguedad, asi que casi siempre no actualiza ni un renglon y nunca hay que leer
 * antes para decidir. Como mucho, un renglon por persona por minuto.
 */

/** No se vuelve a escribir la marca hasta que la vieja tenga esta edad. */
export const LATIDO = 60_000;

/**
 * Cuanto dura encendido el punto sin nueva senial.
 *
 * Mas que el reloj del menu (15 s) y por mucho: con un margen corto, un respingo de red o una
 * pestania que el navegador duerme medio minuto apagarian el punto de alguien que esta ahi
 * sentado. Vale mas pecar de "en linea" un minuto de mas que parpadear.
 */
export const VIGENCIA = 90_000;

/**
 * Deja constancia de que esta persona anda por aqui.
 *
 * Una sola sentencia y sin lectura previa: el `lt` hace de candado. Si la marca es reciente, el
 * `updateMany` no encuentra renglon y no escribe nada.
 */
export async function marcarVisto(cliente: Cliente, userId: string, ahora = new Date()) {
  const viejo = new Date(ahora.getTime() - LATIDO);
  await cliente.user.updateMany({
    where: { id: userId, OR: [{ lastSeenAt: null }, { lastSeenAt: { lt: viejo } }] },
    data: { lastSeenAt: ahora },
  });
}

/** Si el punto va prendido. */
export function enLinea(lastSeenAt: Date | null | undefined, ahora = new Date()): boolean {
  if (!lastSeenAt) return false;
  return ahora.getTime() - new Date(lastSeenAt).getTime() < VIGENCIA;
}

/**
 * Lo que dice el renglon de abajo del nombre.
 *
 * Nulo cuando no hay nada que afirmar. Una marca nula NO es "nunca entra": es "no se le ha visto
 * desde que esto existe", y como el campo nacio ayer, decirle a alguien "nunca ha entrado"
 * seria mentirle de la manera mas facil de creer. Mejor no decir nada.
 */
export function textoDePresencia(
  lastSeenAt: Date | null | undefined,
  ahora = new Date(),
): string | null {
  if (!lastSeenAt) return null;
  if (enLinea(lastSeenAt, ahora)) return "En linea";

  const visto = new Date(lastSeenAt);
  const minutos = Math.floor((ahora.getTime() - visto.getTime()) / 60_000);
  if (minutos < 60) {
    const m = Math.max(minutos, 1);
    return `Activo hace ${m} ${m === 1 ? "minuto" : "minutos"}`;
  }

  const horas = Math.floor(minutos / 60);
  if (horas < 24) return `Activo hace ${horas} ${horas === 1 ? "hora" : "horas"}`;

  const dias = Math.floor(horas / 24);
  if (dias <= 7) return `Activo hace ${dias} ${dias === 1 ? "dia" : "dias"}`;

  // Mas de una semana ya no se cuenta en dias: "activo hace 23 dias" obliga a hacer la resta de
  // cabeza para saber de cuando habla.
  return `Activo el ${visto.toLocaleDateString("es-MX", { day: "numeric", month: "short" })}`;
}
