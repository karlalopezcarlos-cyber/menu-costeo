import { prisma } from "@/lib/prisma";
import { veTodasLasSucursales } from "@/lib/permissions";
import type { PrismaClient } from "@/generated/prisma/client";

/**
 * El tablero de avisos de una sucursal: lo que hay publicado, quien lo vio y quien se dio por
 * enterado.
 *
 * Todo lo de aqui esta amarrado a UNA sucursal. No es un detalle de implementacion sino lo que
 * se pidio: un aviso de JARDINES no se asoma en VILLASUR aunque sean del mismo negocio y la
 * misma persona pueda entrar a las dos.
 */

export type Cliente = PrismaClient | Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0];

export type LecturaDeAviso = {
  userId: string;
  nombre: string;
  visto: Date;
  enterado: Date | null;
};

export type AvisoDelTablero = {
  id: string;
  titulo: string;
  cuerpo: string;
  autor: string;
  publicado: Date;
  editado: Date | null;
  archivado: Date | null;
  /** Cuantos lo han visto y cuantos apretaron "Enterado". */
  vistos: number;
  enterados: number;
  /** Cuanta gente puede verlo, para poder decir "8 de 12". */
  destinatarios: number;
  /** Como esta quien esta mirando el tablero ahorita. */
  loVi: boolean;
  meDiPorEnterado: boolean;
  /** El detalle con nombres. Solo se arma para quien puede publicar (ver cargarTablero). */
  lecturas: LecturaDeAviso[];
  /** Quien todavia no se da por enterado. Tambien solo para quien publica. */
  faltan: string[];
};

export type Tablero = {
  avisos: AvisoDelTablero[];
  /** Cuantos hay retirados, para poder ofrecer verlos sin traerlos siempre. */
  archivados: number;
};

function nombreDe(u: { name: string | null; email: string } | null): string {
  if (!u) return "Alguien que ya no esta en el sistema";
  return u.name?.trim() || u.email;
}

/**
 * Quien puede ver el tablero de esta sucursal.
 *
 * Es el denominador del "visto 8 de 12", asi que tiene que coincidir con quien de verdad
 * puede abrirlo: la gente activa del negocio que ademas alcanza esta sucursal, ya sea porque
 * la trae asignada o porque su papel ve todas. La misma regla que usa el selector de sucursal
 * del encabezado; si las dos se separaran, el tablero diria "8 de 12" con doce personas que no
 * son las que pueden entrar.
 */
export async function destinatariosDeLaSucursal(
  organizationId: string,
  sucursalId: string,
  cliente: Cliente = prisma,
): Promise<{ id: string; nombre: string }[]> {
  // Se traen los del negocio y se filtra aqui, en vez de preguntar por el papel en la
  // consulta: quien ve todas las sucursales lo decide veTodasLasSucursales y nada mas. Escribir
  // ["OWNER","SUPERADMIN"] aqui seria una segunda copia de esa lista, y el dia que se agregue
  // un papel las dos dirian cosas distintas sin que nada avise. Son decenas de personas por
  // negocio, asi que filtrar en memoria no cuesta nada.
  const usuarios = await cliente.user.findMany({
    where: { isActive: true, organizaciones: { some: { organizationId } } },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      sucursales: { select: { sucursalId: true } },
    },
    orderBy: { name: "asc" },
  });
  return usuarios
    .filter(
      (u) =>
        veTodasLasSucursales(u.role) || u.sucursales.some((x) => x.sucursalId === sucursalId),
    )
    .map((u) => ({ id: u.id, nombre: nombreDe(u) }));
}

export async function cargarTablero(
  organizationId: string,
  sucursalId: string,
  userId: string,
  opciones: { conNombres: boolean; archivados?: boolean } = { conNombres: false },
  cliente: Cliente = prisma,
): Promise<Tablero> {
  const verArchivados = opciones.archivados === true;
  const [avisos, archivados, gente] = await Promise.all([
    cliente.announcement.findMany({
      where: { sucursalId, ...(verArchivados ? { NOT: { archivedAt: null } } : { archivedAt: null }) },
      orderBy: { createdAt: "desc" },
      include: {
        publishedBy: { select: { name: true, email: true } },
        reads: {
          select: {
            userId: true,
            readAt: true,
            acknowledgedAt: true,
            user: { select: { name: true, email: true } },
          },
        },
      },
    }),
    cliente.announcement.count({ where: { sucursalId, NOT: { archivedAt: null } } }),
    destinatariosDeLaSucursal(organizationId, sucursalId, cliente),
  ]);

  return {
    archivados,
    avisos: avisos.map((a) => {
      const mia = a.reads.find((r) => r.userId === userId);
      const enterados = a.reads.filter((r) => r.acknowledgedAt !== null);
      const yaSabe = new Set(enterados.map((r) => r.userId));
      return {
        id: a.id,
        titulo: a.title,
        cuerpo: a.body,
        autor: nombreDe(a.publishedBy),
        publicado: a.createdAt,
        // Solo se dice "editado" cuando de verdad se toco despues de publicar; updatedAt se
        // mueve tambien al archivar, asi que un segundo de diferencia no cuenta como edicion.
        editado: a.updatedAt.getTime() - a.createdAt.getTime() > 1000 ? a.updatedAt : null,
        archivado: a.archivedAt,
        vistos: a.reads.length,
        enterados: enterados.length,
        destinatarios: gente.length,
        loVi: mia !== undefined,
        meDiPorEnterado: mia?.acknowledgedAt != null,
        lecturas: opciones.conNombres
          ? a.reads
              .map((r) => ({
                userId: r.userId,
                nombre: nombreDe(r.user),
                visto: r.readAt,
                enterado: r.acknowledgedAt,
              }))
              .sort((x, y) => x.nombre.localeCompare(y.nombre, "es"))
          : [],
        faltan: opciones.conNombres
          ? gente.filter((g) => !yaSabe.has(g.id)).map((g) => g.nombre)
          : [],
      };
    }),
  };
}

/**
 * Cuantos avisos no ha visto esta persona en esta sucursal.
 *
 * Es el numero del megafono del encabezado. A diferencia del de la campanita de alertas, este
 * si se calcula del lado del servidor en cada pantalla: son dos columnas indexadas y una
 * cuenta, no los segundos que cuesta medir la cobertura de cada articulo.
 */
export async function avisosSinVer(sucursalId: string, userId: string): Promise<number> {
  return prisma.announcement.count({
    where: { sucursalId, archivedAt: null, reads: { none: { userId } } },
  });
}
