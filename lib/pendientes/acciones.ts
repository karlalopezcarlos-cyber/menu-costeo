import { genteDeLaSucursal, type Cliente } from "@/lib/gente/sucursal";

/**
 * Escribir en la libreta: anotar, corregir, palomear, borrar, compartir y mandar.
 *
 * Recibe la transaccion desde fuera, igual que lib/avisos/publicar.ts y lib/gastos/editar.ts,
 * para poder probarse contra la base de produccion de verdad y deshacerlo todo al final.
 *
 * Devuelve el error, nunca lo lanza: en produccion Next se come el mensaje de lo que se lanza
 * desde una accion de servidor y la persona ve una pantalla en blanco (la regla completa esta
 * en app/(app)/_components/AvisoDeError.tsx).
 *
 * La regla que se repite en cada funcion: se toca lo que es MIO. El where siempre lleva
 * `participantes: { some: { userId } }`, asi que conocer el id de un pendiente ajeno no
 * alcanza para nada.
 */

export type Quien = {
  organizationId: string;
  sucursalId: string;
  userId: string;
};

export type Resultado = { error?: string; id?: string };

const LARGO_TEXTO = 500;
/** Dos megas de captura. Una pantalla cabe de sobra, y mas que eso es una foto, no un recorte. */
export const MAX_IMAGEN = 2 * 1024 * 1024;
const TIPOS_DE_IMAGEN = ["image/png", "image/jpeg", "image/webp", "image/gif"];

function revisarTexto(texto: string): string | null {
  const t = texto.trim();
  if (t.length === 0) return "El pendiente no puede ir vacio.";
  if (t.length > LARGO_TEXTO) return `El pendiente no puede pasar de ${LARGO_TEXTO} caracteres.`;
  return null;
}

/** Mio es aquel en el que participo. Lo demas no existe para mi, ni sabiendo el id. */
async function mio(tx: Cliente, quien: Quien, id: string) {
  return tx.pendiente.findFirst({
    where: { id, participantes: { some: { userId: quien.userId } } },
    select: { id: true, sucursalId: true, organizationId: true },
  });
}

export async function anotarPendiente(
  tx: Cliente,
  quien: Quien,
  datos: { texto: string; imagen?: { bytes: Uint8Array<ArrayBuffer>; mime: string; nombre: string } | null },
): Promise<Resultado> {
  const malo = revisarTexto(datos.texto);
  if (malo) return { error: malo };
  const malaImagen = datos.imagen ? revisarImagen(datos.imagen) : null;
  if (malaImagen) return { error: malaImagen };

  const p = await tx.pendiente.create({
    data: {
      organizationId: quien.organizationId,
      sucursalId: quien.sucursalId,
      texto: datos.texto.trim(),
      createdByUserId: quien.userId,
      ...(datos.imagen
        ? {
            imagen: datos.imagen.bytes,
            imagenMime: datos.imagen.mime,
            imagenNombre: datos.imagen.nombre,
          }
        : {}),
      participantes: { create: { userId: quien.userId } },
    },
    select: { id: true },
  });
  return { id: p.id };
}

function revisarImagen(imagen: { bytes: Uint8Array<ArrayBuffer>; mime: string }): string | null {
  if (!TIPOS_DE_IMAGEN.includes(imagen.mime)) {
    return "La captura tiene que ser una imagen (PNG, JPG, WEBP o GIF).";
  }
  if (imagen.bytes.byteLength > MAX_IMAGEN) {
    return "La captura pesa mas de 2 MB. Recorta la pantalla o guardala mas chica.";
  }
  if (imagen.bytes.byteLength === 0) return "La captura llego vacia.";
  return null;
}

export async function corregirPendiente(
  tx: Cliente,
  quien: Quien,
  datos: { id: string; texto: string },
): Promise<Resultado> {
  const malo = revisarTexto(datos.texto);
  if (malo) return { error: malo };
  const p = await mio(tx, quien, datos.id);
  if (!p) return { error: "Ese pendiente no existe o no es tuyo." };

  // Se corrige para TODOS los que lo tienen: es la misma tarea, no una copia por persona. Lo
  // que es de cada quien es la palomita, no el texto.
  await tx.pendiente.update({ where: { id: p.id }, data: { texto: datos.texto.trim() } });
  return { id: p.id };
}

export async function palomearPendiente(
  tx: Cliente,
  quien: Quien,
  datos: { id: string; hecho: boolean },
): Promise<Resultado> {
  const p = await mio(tx, quien, datos.id);
  if (!p) return { error: "Ese pendiente no existe o no es tuyo." };

  // Solo MI palomita. Si lo comparto con alguien, que yo lo termine no se lo termina a el.
  await tx.pendienteParticipante.update({
    where: { pendienteId_userId: { pendienteId: p.id, userId: quien.userId } },
    data: { doneAt: datos.hecho ? new Date() : null },
  });
  return { id: p.id };
}

export async function quitarPendiente(tx: Cliente, quien: Quien, id: string): Promise<Resultado> {
  const p = await mio(tx, quien, id);
  if (!p) return { error: "Ese pendiente no existe o no es tuyo." };

  // Borrar lo saca de MI lista, no de la de los demas. Que alguien limpie su libreta no puede
  // desaparecerle la tarea a la otra persona con la que la comparte. Cuando ya no le queda
  // nadie, ahi si se va del todo y se lleva la captura con el.
  await tx.pendienteParticipante.delete({
    where: { pendienteId_userId: { pendienteId: p.id, userId: quien.userId } },
  });
  const quedan = await tx.pendienteParticipante.count({ where: { pendienteId: p.id } });
  if (quedan === 0) await tx.pendiente.delete({ where: { id: p.id } });
  return { id: p.id };
}

export async function ponerCaptura(
  tx: Cliente,
  quien: Quien,
  datos: { id: string; imagen: { bytes: Uint8Array<ArrayBuffer>; mime: string; nombre: string } | null },
): Promise<Resultado> {
  const p = await mio(tx, quien, datos.id);
  if (!p) return { error: "Ese pendiente no existe o no es tuyo." };
  if (datos.imagen) {
    const malo = revisarImagen(datos.imagen);
    if (malo) return { error: malo };
  }

  await tx.pendiente.update({
    where: { id: p.id },
    data: datos.imagen
      ? {
          imagen: datos.imagen.bytes,
          imagenMime: datos.imagen.mime,
          imagenNombre: datos.imagen.nombre,
        }
      : { imagen: null, imagenMime: null, imagenNombre: null },
  });
  return { id: p.id };
}

const LARGO_COMENTARIO = 1000;

/**
 * Comentar un pendiente.
 *
 * Puede comentar cualquiera que lo tenga, no solo quien lo escribio: en una tarea compartida
 * el hilo es de los dos. Y se puede comentar uno propio, que entonces es una bitacora de como
 * va --"ya le hable, falta que conteste"-- que es justo lo que se pierde cuando esas cosas se
 * dicen por fuera.
 */
export async function comentarPendiente(
  tx: Cliente,
  quien: Quien,
  datos: { id: string; texto: string },
): Promise<Resultado> {
  const texto = datos.texto.trim();
  if (texto.length === 0) return { error: "El comentario no puede ir vacio." };
  if (texto.length > LARGO_COMENTARIO) {
    return { error: `El comentario no puede pasar de ${LARGO_COMENTARIO} caracteres.` };
  }
  const p = await mio(tx, quien, datos.id);
  if (!p) return { error: "Ese pendiente no existe o no es tuyo." };

  const c = await tx.pendienteComentario.create({
    data: { pendienteId: p.id, userId: quien.userId, texto },
    select: { id: true },
  });
  return { id: c.id };
}

/** Borrar un comentario: el PROPIO. Lo que dijo el otro no se toca. */
export async function borrarComentario(
  tx: Cliente,
  quien: Quien,
  comentarioId: string,
): Promise<Resultado> {
  const c = await tx.pendienteComentario.findFirst({
    // Las dos condiciones: que sea mio Y que siga siendo de un pendiente que tengo. La
    // segunda sobra hoy, pero el dia que alguien deje de compartir un pendiente no debe poder
    // seguir borrando cosas de un hilo al que ya no pertenece.
    where: {
      id: comentarioId,
      userId: quien.userId,
      pendiente: { participantes: { some: { userId: quien.userId } } },
    },
    select: { id: true },
  });
  if (!c) return { error: "Ese comentario no existe o no es tuyo." };

  await tx.pendienteComentario.delete({ where: { id: c.id } });
  return { id: c.id };
}

/** Que la otra persona sea de mi misma sucursal. Es el unico lugar donde se decide eso. */
async function alcanzable(tx: Cliente, quien: Quien, userId: string): Promise<boolean> {
  if (userId === quien.userId) return false;
  const gente = await genteDeLaSucursal(quien.organizationId, quien.sucursalId, tx);
  return gente.some((g) => g.id === userId);
}

/** Compartir: le sale a los dos, y cada quien lleva su palomita. */
export async function compartirPendiente(
  tx: Cliente,
  quien: Quien,
  datos: { id: string; conUserId: string },
): Promise<Resultado> {
  const p = await mio(tx, quien, datos.id);
  if (!p) return { error: "Ese pendiente no existe o no es tuyo." };
  if (!(await alcanzable(tx, quien, datos.conUserId))) {
    return { error: "Solo puedes compartir con gente de tu misma sucursal." };
  }

  const yaLoTiene = await tx.pendienteParticipante.findUnique({
    where: { pendienteId_userId: { pendienteId: p.id, userId: datos.conUserId } },
    select: { id: true },
  });
  // Compartir dos veces con la misma persona no se lo pone dos veces en su lista, y sobre
  // todo NO le borra la palomita si ya lo hizo.
  if (yaLoTiene) return { id: p.id };

  await tx.pendienteParticipante.create({
    data: { pendienteId: p.id, userId: datos.conUserId, fromUserId: quien.userId },
  });
  return { id: p.id };
}

/** Mandarlo: pasa a su lista y se va de la mia. */
export async function mandarPendiente(
  tx: Cliente,
  quien: Quien,
  datos: { id: string; aUserId: string },
): Promise<Resultado> {
  const p = await mio(tx, quien, datos.id);
  if (!p) return { error: "Ese pendiente no existe o no es tuyo." };
  if (!(await alcanzable(tx, quien, datos.aUserId))) {
    return { error: "Solo puedes mandarle tareas a gente de tu misma sucursal." };
  }

  const yaLoTiene = await tx.pendienteParticipante.findUnique({
    where: { pendienteId_userId: { pendienteId: p.id, userId: datos.aUserId } },
    select: { id: true },
  });
  if (!yaLoTiene) {
    await tx.pendienteParticipante.create({
      data: { pendienteId: p.id, userId: datos.aUserId, fromUserId: quien.userId },
    });
  }
  // Y se va de la mia. Primero se agrega y luego se quita, en la misma transaccion: al reves,
  // un tropiezo a la mitad dejaria la tarea sin nadie y el pendiente se borraria solo.
  await tx.pendienteParticipante.delete({
    where: { pendienteId_userId: { pendienteId: p.id, userId: quien.userId } },
  });
  return { id: p.id };
}
