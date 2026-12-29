import { genteQueAlcanzo, type Cliente } from "@/lib/gente/sucursal";
import { alcanzable, cortePorAntiguedad, type Quien } from "@/lib/chat/conversaciones";

/**
 * FondoChat: escribir. Mandar, borrar y marcar leido, mas abrir una conversacion directa.
 *
 * Recibe la transaccion desde fuera, igual que lib/pendientes/acciones.ts, para poder probarse
 * contra la base de produccion de verdad y deshacerlo todo al final.
 *
 * Devuelve el error, nunca lo lanza: en produccion Next se come el mensaje de lo que se lanza
 * desde una accion de servidor (la regla completa esta en
 * app/(app)/_components/AvisoDeError.tsx).
 */

export type Resultado = { error?: string; id?: string };

const LARGO_MENSAJE = 2000;

/**
 * El grupo de la sucursal, creandolo si es la primera vez que alguien escribe en el.
 *
 * No se crea de antemano en cada sucursal: una conversacion vacia en quince sucursales el dia
 * del estreno no le sirve a nadie. Nace cuando alguien dice algo.
 */
export async function asegurarGrupo(cliente: Cliente, quien: Quien): Promise<string> {
  const existente = await cliente.conversacion.findFirst({
    where: {
      sucursalId: quien.sucursalId,
      organizationId: quien.organizationId,
      esGrupo: true,
    },
    select: { id: true },
  });
  if (existente) return existente.id;

  const nueva = await cliente.conversacion.create({
    data: {
      organizationId: quien.organizationId,
      sucursalId: quien.sucursalId,
      esGrupo: true,
    },
    select: { id: true },
  });
  return nueva.id;
}

/**
 * La conversacion directa con alguien, creandola si no existe.
 *
 * Con quien comparta CUALQUIERA de mis sucursales, no solo la que tengo elegida arriba. Una
 * conversacion entre dos personas no pertenece a un local: pertenece a esas dos personas. Atada
 * a la sucursal, quien trabaja en dos --11 de las 25 personas activas-- terminaba con un hilo
 * por sucursal y los mensajes se le perdian segun donde estuviera parado.
 *
 * Nace sin sucursal, y por eso se busca sin ella: con el filtro puesto, la misma pareja habria
 * seguido estrenando un hilo cada vez que cambiara de local.
 *
 * Nunca conmigo mismo: un chat de uno no significa nada y romperia el supuesto de "dos
 * participantes".
 */
export async function abrirDirecta(
  cliente: Cliente,
  quien: Quien,
  conUserId: string,
): Promise<Resultado> {
  if (conUserId === quien.userId) {
    return { error: "No puedes abrir una conversacion contigo mismo." };
  }
  const gente = await genteQueAlcanzo(quien.organizationId, quien.userId, cliente);
  if (!gente.some((g) => g.id === conUserId)) {
    return { error: "Solo puedes escribirle a gente con la que compartes sucursal." };
  }

  // Una conversacion donde estamos los dos y que no es el grupo. El AND de dos `some` es lo
  // que lo vuelve exacto: con un solo `some` encontraria cualquiera donde este yo.
  const existente = await cliente.conversacion.findFirst({
    where: {
      organizationId: quien.organizationId,
      esGrupo: false,
      AND: [
        { participantes: { some: { userId: quien.userId } } },
        { participantes: { some: { userId: conUserId } } },
      ],
    },
    select: { id: true },
  });
  if (existente) return { id: existente.id };

  const nueva = await cliente.conversacion.create({
    data: {
      organizationId: quien.organizationId,
      sucursalId: null,
      esGrupo: false,
      participantes: { create: [{ userId: quien.userId }, { userId: conUserId }] },
    },
    select: { id: true },
  });
  return { id: nueva.id };
}

/**
 * Mandar un mensaje.
 *
 * Aqui tambien se barre lo vencido. Se hace al escribir y no al leer a proposito: mandar ya es
 * una escritura y pasa muchas menos veces que abrir el chat, asi que la limpieza no le cuesta
 * nada a quien nada mas esta leyendo. Y no es la que hace cumplir la regla --eso lo hace el
 * corte al leer--, nada mas es la que libera el espacio.
 */
export async function mandarMensaje(
  cliente: Cliente,
  quien: Quien,
  datos: { conversacionId: string; texto: string },
): Promise<Resultado> {
  const texto = datos.texto.trim();
  if (texto.length === 0) return { error: "El mensaje no puede ir vacio." };
  if (texto.length > LARGO_MENSAJE) {
    return { error: `El mensaje no puede pasar de ${LARGO_MENSAJE} caracteres.` };
  }

  const c = await alcanzable(cliente, quien, datos.conversacionId);
  if (!c) return { error: "Esa conversacion no existe o no es tuya." };

  const m = await cliente.mensaje.create({
    data: { conversacionId: c.id, userId: quien.userId, texto },
    select: { id: true, createdAt: true },
  });

  // Quien escribe ya leyo lo suyo: se adelanta su marca para que su propio mensaje no le
  // aparezca como pendiente de leer en otra pestana.
  await marcarLeido(cliente, quien, c.id, m.createdAt);

  await barrerVencidos(cliente, c.id);
  return { id: m.id };
}

/**
 * Borrar un mensaje: el PROPIO, y queda la lapida.
 *
 * El renglon se queda con el texto vacio en vez de desaparecer. En una conversacion de dos, un
 * mensaje que se esfuma deja a la otra persona dudando si lo imagino; "Mensaje borrado" dice
 * la verdad sin guardar lo que se dijo.
 */
export async function borrarMensaje(
  cliente: Cliente,
  quien: Quien,
  mensajeId: string,
): Promise<Resultado> {
  const m = await cliente.mensaje.findFirst({
    where: { id: mensajeId, userId: quien.userId, deletedAt: null },
    select: { id: true, conversacionId: true },
  });
  if (!m) return { error: "Ese mensaje no existe o no es tuyo." };

  // Que siga siendo una conversacion que alcanzo. Hoy sobra, pero el dia que alguien salga de
  // una sucursal no debe poder seguir tocando lo que quedo en su chat.
  const c = await alcanzable(cliente, quien, m.conversacionId);
  if (!c) return { error: "Esa conversacion ya no es tuya." };

  await cliente.mensaje.update({
    where: { id: m.id },
    // El texto se vacia de verdad: borrar tiene que borrar, no esconder.
    data: { deletedAt: new Date(), texto: "" },
  });
  return { id: m.id };
}

/** Hasta donde ha leido esta persona. Nunca se mueve para atras. */
export async function marcarLeido(
  cliente: Cliente,
  quien: Quien,
  conversacionId: string,
  hasta: Date = new Date(),
): Promise<void> {
  const fila = await cliente.conversacionParticipante.findUnique({
    where: { conversacionId_userId: { conversacionId, userId: quien.userId } },
    select: { id: true, lastReadAt: true },
  });

  if (!fila) {
    // En el grupo la fila no existe hasta la primera vez que alguien lo abre: pertenecer al
    // grupo se calcula, la fila es nada mas donde se guarda hasta donde leyo.
    await cliente.conversacionParticipante.create({
      data: { conversacionId, userId: quien.userId, lastReadAt: hasta },
    });
    return;
  }
  // Para atras nunca: dos pestanas abiertas no pueden "des-leer" lo que ya se leyo.
  if (fila.lastReadAt && fila.lastReadAt >= hasta) return;
  await cliente.conversacionParticipante.update({
    where: { id: fila.id },
    data: { lastReadAt: hasta },
  });
}

/** Borra de verdad lo que ya paso el corte. */
export async function barrerVencidos(cliente: Cliente, conversacionId: string): Promise<number> {
  const { count } = await cliente.mensaje.deleteMany({
    where: { conversacionId, createdAt: { lt: cortePorAntiguedad() } },
  });
  return count;
}
