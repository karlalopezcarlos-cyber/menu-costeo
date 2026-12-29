"use server";

import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import {
  avisoDeMensajes,
  cargarBandeja,
  leerConversacion,
  type DelOtroLado,
  type LecturaAjena,
  type AvisoDeChat,
  type Bandeja,
  type Mensaje,
  type Quien,
} from "@/lib/chat/conversaciones";
import {
  abrirDirecta,
  asegurarGrupo,
  borrarMensaje,
  mandarMensaje,
  marcarLeido,
} from "@/lib/chat/mensajes";
import { marcarVisto } from "@/lib/chat/presencia";

/**
 * Las acciones de FondoChat: delgadas, como las de la libreta y el tablero.
 *
 * Igual que en los pendientes, lo que cambia la bandeja devuelve la bandeja entera ya
 * recalculada: el chat vive en un panel encima de cualquier pantalla y no puede recargarla.
 */

type ConBandeja = { error?: string; bandeja?: Bandeja };
type ConMensajes = {
  error?: string;
  mensajes?: Mensaje[];
  titulo?: string;
  esGrupo?: boolean;
  /** Hasta donde leyeron los demas, para el renglon de "Visto". Lo pone leerConversacion. */
  lecturas?: LecturaAjena[];
  /** Con quien hablo y cuando se le vio, para el "En linea". Nulo en el grupo. */
  otro?: DelOtroLado | null;
  bandeja?: Bandeja;
};

async function quienSoy(): Promise<Quien> {
  const user = await requireSucursalContext();

  // La senial de vida va aqui, en lo que TODAS las acciones del chat llaman primero: los dos
  // relojes que ya corren --el del menu cada 15 s y el del panel cada 2 s-- pasan por aqui, asi
  // que la presencia no estrena ni una peticion. Sin await a proposito seria peor: una escritura
  // suelta puede quedarse a medias cuando la respuesta ya se fue, y esta es barata --una
  // sentencia que casi siempre no toca ningun renglon, porque trae su propio filtro de un
  // minuto--.
  await marcarVisto(prisma, user.id);

  return {
    organizationId: user.organizationId,
    sucursalId: user.sucursalId,
    userId: user.id,
  };
}

/**
 * Lo unico que pregunta el menu mientras trabajas, con el chat cerrado: cuantos faltan y cual
 * fue el ultimo.
 *
 * Es a proposito lo mas barato que hay aqui: dos consultas de conteo, sin la bandeja ni la
 * lista de la gente. Lo contesta toda la plantilla cada pocos segundos en toda pantalla, asi
 * que lo que cueste se multiplica por todo el dia de todas las sucursales.
 */
export async function hayAlgoNuevo(): Promise<{ error?: string; aviso?: AvisoDeChat }> {
  const quien = await quienSoy();
  return { aviso: await avisoDeMensajes(quien) };
}

export async function verBandeja(): Promise<ConBandeja> {
  const quien = await quienSoy();
  return { bandeja: await cargarBandeja(quien) };
}

/**
 * Abrir una conversacion: sus mensajes, y de paso marcarla leida.
 *
 * Devuelve tambien la bandeja porque abrir baja el numerito, y el panel tiene que enterarse
 * sin tener que volver a preguntar.
 */
export async function abrir(conversacionId: string): Promise<ConMensajes> {
  const quien = await quienSoy();
  const leido = await leerConversacion(quien, conversacionId);
  if (leido.error) return { error: leido.error };

  await prisma.$transaction((tx) => marcarLeido(tx, quien, conversacionId));
  return { ...leido, bandeja: await cargarBandeja(quien) };
}

/**
 * Lo que pregunta el panel cada pocos segundos mientras esta abierto.
 *
 * NO marca leido: si lo hiciera, tener el chat abierto en otra pestana borraria el numerito de
 * conversaciones que nadie esta mirando.
 */
export async function refrescar(conversacionId: string | null): Promise<ConMensajes> {
  const quien = await quienSoy();
  const bandeja = await cargarBandeja(quien);
  if (!conversacionId) return { bandeja };

  const leido = await leerConversacion(quien, conversacionId);
  if (leido.error) return { error: leido.error, bandeja };
  return { ...leido, bandeja };
}

export async function mandar(conversacionId: string, texto: string): Promise<ConMensajes> {
  const quien = await quienSoy();
  const resultado = await prisma.$transaction((tx) =>
    mandarMensaje(tx, quien, { conversacionId, texto }),
  );
  if (resultado.error) return { error: resultado.error };

  const leido = await leerConversacion(quien, conversacionId);
  return { ...leido, bandeja: await cargarBandeja(quien) };
}

export async function borrar(
  mensajeId: string,
  conversacionId: string,
): Promise<ConMensajes> {
  const quien = await quienSoy();
  const resultado = await prisma.$transaction((tx) => borrarMensaje(tx, quien, mensajeId));
  if (resultado.error) return { error: resultado.error };

  const leido = await leerConversacion(quien, conversacionId);
  return { ...leido, bandeja: await cargarBandeja(quien) };
}

/** Empezar (o retomar) una conversacion con alguien de la sucursal. */
export async function escribirle(conUserId: string): Promise<ConMensajes & { id?: string }> {
  const quien = await quienSoy();
  const resultado = await prisma.$transaction((tx) => abrirDirecta(tx, quien, conUserId));
  if (resultado.error || !resultado.id) return { error: resultado.error ?? "No se pudo abrir." };

  const leido = await leerConversacion(quien, resultado.id);
  return { ...leido, id: resultado.id, bandeja: await cargarBandeja(quien) };
}

/** Abrir el grupo de la sucursal, creandolo si es la primera vez. */
export async function abrirGrupo(): Promise<ConMensajes & { id?: string }> {
  const quien = await quienSoy();
  const id = await prisma.$transaction((tx) => asegurarGrupo(tx, quien));
  const leido = await leerConversacion(quien, id);
  if (leido.error) return { error: leido.error };

  await prisma.$transaction((tx) => marcarLeido(tx, quien, id));
  return { ...leido, id, bandeja: await cargarBandeja(quien) };
}
