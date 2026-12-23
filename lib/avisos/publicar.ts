import { hasPermission } from "@/lib/permissions";
import type { UserPermission } from "@/generated/prisma/client";
import type { Cliente } from "./tablero";

/**
 * Escribir en el tablero: publicar, corregir, retirar, y las dos marcas de lectura.
 *
 * Recibe la transaccion desde fuera, igual que lib/gastos/editar.ts y por la misma razon: asi
 * se puede probar contra la base de produccion de verdad y deshacerlo todo al final, en vez de
 * probarlo contra una base de mentiras que nunca se parece a la real.
 *
 * Devuelve el error, nunca lo lanza. En produccion Next se come el mensaje de cualquier error
 * lanzado desde una accion de servidor y la persona ve una pantalla en blanco; la regla esta
 * escrita completa en app/(app)/_components/AvisoDeError.tsx.
 */

export type Quien = {
  organizationId: string;
  sucursalId: string;
  userId: string;
  role: string;
  permissions: UserPermission[];
};

export type Resultado = { error?: string; id?: string };

const LARGO_TITULO = 120;
const LARGO_CUERPO = 4000;

export function puedePublicar(quien: Pick<Quien, "role" | "permissions">): boolean {
  return hasPermission(quien.role, quien.permissions, "PUBLISH_ANNOUNCEMENTS");
}

function revisarTexto(titulo: string, cuerpo: string): string | null {
  const t = titulo.trim();
  const c = cuerpo.trim();
  if (t.length < 3) return "El aviso necesita un titulo de al menos 3 letras.";
  if (t.length > LARGO_TITULO) return `El titulo no puede pasar de ${LARGO_TITULO} caracteres.`;
  if (c.length === 0) return "El aviso no puede ir vacio.";
  if (c.length > LARGO_CUERPO) return `El aviso no puede pasar de ${LARGO_CUERPO} caracteres.`;
  return null;
}

export async function publicarAviso(
  tx: Cliente,
  quien: Quien,
  datos: { titulo: string; cuerpo: string },
): Promise<Resultado> {
  if (!puedePublicar(quien)) {
    return { error: "No tienes permiso para publicar avisos en el tablero." };
  }
  const malo = revisarTexto(datos.titulo, datos.cuerpo);
  if (malo) return { error: malo };

  const aviso = await tx.announcement.create({
    data: {
      organizationId: quien.organizationId,
      // La sucursal es la ACTIVA de quien publica, no una que venga del formulario. Un dueno
      // ve varias sucursales, y si el destino viajara en el formulario, cambiarlo en el
      // navegador publicaria en la sucursal de al lado. Para publicar en otra, se cambia de
      // sucursal arriba, que es como se hace todo lo demas en la app.
      sucursalId: quien.sucursalId,
      title: datos.titulo.trim(),
      body: datos.cuerpo.trim(),
      publishedByUserId: quien.userId,
      // Quien lo escribe ya lo leyo, y darle por enterado de lo que el mismo publico tampoco
      // es una pregunta: cuenta desde el minuto uno.
      reads: { create: { userId: quien.userId, acknowledgedAt: new Date() } },
    },
    select: { id: true },
  });
  return { id: aviso.id };
}

/** Buscar un aviso EN ESTA SUCURSAL. Fuera de ella no existe, ni para leerlo ni para tocarlo. */
async function avisoDeLaSucursal(tx: Cliente, quien: Quien, id: string) {
  return tx.announcement.findFirst({
    where: { id, sucursalId: quien.sucursalId, organizationId: quien.organizationId },
    select: { id: true, archivedAt: true },
  });
}

export async function corregirAviso(
  tx: Cliente,
  quien: Quien,
  datos: { id: string; titulo: string; cuerpo: string },
): Promise<Resultado> {
  if (!puedePublicar(quien)) return { error: "No tienes permiso para corregir avisos." };
  const malo = revisarTexto(datos.titulo, datos.cuerpo);
  if (malo) return { error: malo };

  const aviso = await avisoDeLaSucursal(tx, quien, datos.id);
  if (!aviso) return { error: "Ese aviso no existe o no es de esta sucursal." };

  await tx.announcement.update({
    where: { id: aviso.id },
    data: { title: datos.titulo.trim(), body: datos.cuerpo.trim() },
  });
  // Los vistos NO se borran al corregir. Se penso en borrarlos para que todos lo volvieran a
  // leer, y es peor: cualquiera que arregle una coma dejaria a toda la sucursal apareciendo
  // como que no se entero, y el tablero empezaria a mentir. La tarjeta dice "editado" y con
  // eso cada quien decide si vuelve a leerlo.
  return { id: aviso.id };
}

export async function retirarAviso(tx: Cliente, quien: Quien, id: string): Promise<Resultado> {
  if (!puedePublicar(quien)) return { error: "No tienes permiso para retirar avisos." };
  const aviso = await avisoDeLaSucursal(tx, quien, id);
  if (!aviso) return { error: "Ese aviso no existe o no es de esta sucursal." };
  if (aviso.archivedAt) return { id: aviso.id };

  // Se retira, no se borra: los vistos y los enterados son la constancia de que esa gente si
  // lo leyo en su momento, y eso no se tira por quitar un papel del corcho.
  await tx.announcement.update({ where: { id: aviso.id }, data: { archivedAt: new Date() } });
  return { id: aviso.id };
}

export async function regresarAvisoAlTablero(
  tx: Cliente,
  quien: Quien,
  id: string,
): Promise<Resultado> {
  if (!puedePublicar(quien)) return { error: "No tienes permiso para mover avisos." };
  const aviso = await avisoDeLaSucursal(tx, quien, id);
  if (!aviso) return { error: "Ese aviso no existe o no es de esta sucursal." };
  await tx.announcement.update({ where: { id: aviso.id }, data: { archivedAt: null } });
  return { id: aviso.id };
}

/**
 * El visto: se escribe solo, cuando el aviso estuvo en pantalla.
 *
 * No necesita permiso --leer el tablero lo puede hacer cualquiera de la sucursal-- pero si
 * necesita que los avisos sean de SU sucursal, que es lo que revisa el where de abajo. Pasar
 * ids de otra sucursal no escribe nada.
 */
export async function marcarVistos(
  tx: Cliente,
  quien: Quien,
  ids: string[],
): Promise<{ marcados: number }> {
  if (ids.length === 0) return { marcados: 0 };
  const suyos = await tx.announcement.findMany({
    where: { id: { in: ids }, sucursalId: quien.sucursalId, organizationId: quien.organizationId },
    select: { id: true },
  });

  // skipDuplicates es justo lo que hace falta: el que ya tenia visto se salta sin tocarse, asi
  // que volver a abrir el tablero no mueve la hora. La primera vez es la que importa, y es la
  // unica que se puede defender si alguien pregunta desde cuando lo sabia.
  const { count } = await tx.announcementRead.createMany({
    data: suyos.map((a) => ({ announcementId: a.id, userId: quien.userId })),
    skipDuplicates: true,
  });
  return { marcados: count };
}

/** El enterado: lo aprieta la persona. Marca el visto tambien, si llegara sin el. */
export async function darsePorEnterado(
  tx: Cliente,
  quien: Quien,
  id: string,
): Promise<Resultado> {
  const aviso = await tx.announcement.findFirst({
    where: { id, sucursalId: quien.sucursalId, organizationId: quien.organizationId },
    select: { id: true },
  });
  if (!aviso) return { error: "Ese aviso no existe o no es de esta sucursal." };

  const previa = await tx.announcementRead.findUnique({
    where: { announcementId_userId: { announcementId: aviso.id, userId: quien.userId } },
    select: { id: true, acknowledgedAt: true },
  });
  // Quien ya se dio por enterado no se vuelve a escribir: la fecha que vale es la primera, no
  // la del ultimo clic. Lo contrario convertiria el registro en "la ultima vez que paso por
  // aqui", que no es lo que alguien va a querer consultar.
  if (previa?.acknowledgedAt) return { id: aviso.id };

  const ahora = new Date();
  if (previa) {
    await tx.announcementRead.update({ where: { id: previa.id }, data: { acknowledgedAt: ahora } });
  } else {
    await tx.announcementRead.create({
      data: { announcementId: aviso.id, userId: quien.userId, acknowledgedAt: ahora },
    });
  }
  return { id: aviso.id };
}
