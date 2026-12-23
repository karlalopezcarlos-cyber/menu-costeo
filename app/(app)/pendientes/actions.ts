"use server";

import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { cargarLibreta, type Libreta } from "@/lib/pendientes/lista";
import {
  anotarPendiente,
  borrarComentario,
  comentarPendiente,
  compartirPendiente,
  corregirPendiente,
  mandarPendiente,
  palomearPendiente,
  ponerCaptura,
  quitarPendiente,
  type Quien,
} from "@/lib/pendientes/acciones";

/**
 * Las acciones de la libreta: delgadas, como las del tablero de avisos.
 *
 * Todas devuelven la libreta entera ya recalculada. Es a proposito: el panel vive encima de
 * cualquier pantalla y no puede recargarla para enterarse del cambio, asi que la accion le
 * regresa el estado nuevo y el panel se repinta con eso. Ademas el avance se recalcula del
 * lado del servidor y no sumando en el navegador, que es como se desincronizan estas cosas.
 */

type Respuesta = { error?: string; libreta?: Libreta };

async function quienSoy(): Promise<Quien & { organizationId: string; sucursalId: string }> {
  const user = await requireSucursalContext();
  return {
    organizationId: user.organizationId,
    sucursalId: user.sucursalId,
    userId: user.id,
  };
}

async function conLibreta(
  quien: Quien,
  resultado: { error?: string },
): Promise<Respuesta> {
  if (resultado.error) return { error: resultado.error };
  return { libreta: await cargarLibreta(quien.organizationId, quien.sucursalId, quien.userId) };
}

export async function verLibreta(): Promise<Respuesta> {
  const quien = await quienSoy();
  return { libreta: await cargarLibreta(quien.organizationId, quien.sucursalId, quien.userId) };
}

/**
 * Anotar. Viene como FormData y no como texto suelto porque puede traer la captura, y un
 * archivo no cabe en un argumento normal de accion de servidor.
 */
export async function anotar(formData: FormData): Promise<Respuesta> {
  const quien = await quienSoy();
  const imagen = await leerCaptura(formData);
  if (imagen && "error" in imagen) return { error: imagen.error };

  const resultado = await prisma.$transaction((tx) =>
    anotarPendiente(tx, quien, { texto: String(formData.get("texto") ?? ""), imagen }),
  );
  return conLibreta(quien, resultado);
}

export async function corregir(id: string, texto: string): Promise<Respuesta> {
  const quien = await quienSoy();
  const resultado = await prisma.$transaction((tx) => corregirPendiente(tx, quien, { id, texto }));
  return conLibreta(quien, resultado);
}

export async function palomear(id: string, hecho: boolean): Promise<Respuesta> {
  const quien = await quienSoy();
  const resultado = await prisma.$transaction((tx) => palomearPendiente(tx, quien, { id, hecho }));
  return conLibreta(quien, resultado);
}

export async function quitar(id: string): Promise<Respuesta> {
  const quien = await quienSoy();
  const resultado = await prisma.$transaction((tx) => quitarPendiente(tx, quien, id));
  return conLibreta(quien, resultado);
}

export async function compartir(id: string, conUserId: string): Promise<Respuesta> {
  const quien = await quienSoy();
  const resultado = await prisma.$transaction((tx) =>
    compartirPendiente(tx, quien, { id, conUserId }),
  );
  return conLibreta(quien, resultado);
}

export async function mandar(id: string, aUserId: string): Promise<Respuesta> {
  const quien = await quienSoy();
  const resultado = await prisma.$transaction((tx) => mandarPendiente(tx, quien, { id, aUserId }));
  return conLibreta(quien, resultado);
}

export async function comentar(id: string, texto: string): Promise<Respuesta> {
  const quien = await quienSoy();
  const resultado = await prisma.$transaction((tx) => comentarPendiente(tx, quien, { id, texto }));
  return conLibreta(quien, resultado);
}

export async function quitarComentario(comentarioId: string): Promise<Respuesta> {
  const quien = await quienSoy();
  const resultado = await prisma.$transaction((tx) =>
    borrarComentario(tx, quien, comentarioId),
  );
  return conLibreta(quien, resultado);
}

export async function cambiarCaptura(formData: FormData): Promise<Respuesta> {
  const quien = await quienSoy();
  const id = String(formData.get("id") ?? "");
  const imagen = await leerCaptura(formData);
  if (imagen && "error" in imagen) return { error: imagen.error };

  const resultado = await prisma.$transaction((tx) => ponerCaptura(tx, quien, { id, imagen }));
  return conLibreta(quien, resultado);
}

export async function quitarCaptura(id: string): Promise<Respuesta> {
  const quien = await quienSoy();
  const resultado = await prisma.$transaction((tx) =>
    ponerCaptura(tx, quien, { id, imagen: null }),
  );
  return conLibreta(quien, resultado);
}

/**
 * Saca la captura del formulario.
 *
 * El tamano se revisa aqui ademas de en la logica: si el archivo llega de todos modos, ya
 * viajo por la red y ya esta en memoria. Revisarlo antes de convertirlo a bytes evita cargar
 * veinte megas nada mas para decir que no.
 */
async function leerCaptura(
  formData: FormData,
): Promise<{ bytes: Uint8Array<ArrayBuffer>; mime: string; nombre: string } | { error: string } | null> {
  const archivo = formData.get("captura");
  if (!(archivo instanceof File) || archivo.size === 0) return null;
  if (archivo.size > 2 * 1024 * 1024) {
    return { error: "La captura pesa mas de 2 MB. Recorta la pantalla o guardala mas chica." };
  }
  return {
    bytes: new Uint8Array(await archivo.arrayBuffer()),
    mime: archivo.type,
    nombre: archivo.name,
  };
}
