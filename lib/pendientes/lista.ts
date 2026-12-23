import { prisma } from "@/lib/prisma";
import { genteDeLaSucursal, type Cliente } from "@/lib/gente/sucursal";

/**
 * La libreta de pendientes de una persona.
 *
 * Todo lo de aqui filtra por userId, siempre. No hay una funcion para ver la lista de otro, y
 * no es un olvido: lo que se pidio fue "solo lo podra ver el", y una libreta que el jefe puede
 * abrir deja de usarse para lo que sirve.
 */

export type Pendiente = {
  id: string;
  texto: string;
  hecho: boolean;
  hechoEl: Date | null;
  creado: Date;
  /** Si trae captura, para pintar la miniatura sin cargar los bytes en la lista. */
  tieneImagen: boolean;
  /** Quien me lo paso, cuando no lo escribi yo. */
  deParteDe: string | null;
  /** Con quien mas lo comparto, y como van ellos. */
  conQuien: { nombre: string; hecho: boolean }[];
  /** El hilo, del mas viejo al mas nuevo. Lo ven los mismos que ven el pendiente. */
  comentarios: { id: string; autor: string; mio: boolean; texto: string; cuando: Date }[];
};

export type Libreta = {
  pendientes: Pendiente[];
  /** De cuantos, cuantos llevo. El avance es MIO: lo que haya hecho el otro no me avanza. */
  total: number;
  hechos: number;
  porcentaje: number;
  /** Con quien se puede compartir: la gente de esta sucursal, menos uno mismo. */
  gente: { id: string; nombre: string }[];
};

export async function cargarLibreta(
  organizationId: string,
  sucursalId: string,
  userId: string,
  cliente: Cliente = prisma,
): Promise<Libreta> {
  const [mios, gente] = await Promise.all([
    cliente.pendienteParticipante.findMany({
      where: { userId },
      orderBy: [{ doneAt: "asc" }, { createdAt: "desc" }],
      select: {
        doneAt: true,
        from: { select: { name: true, email: true } },
        pendiente: {
          // El select es a proposito y hay que mantenerlo asi: SIN `imagen`. Esa columna trae
          // la captura en bytes, y pedirla aqui seria cargar megas de fotos cada vez que
          // alguien abre el panel, para pintar una miniatura que casi nunca se mira. Se sirve
          // por su propia ruta, igual que la foto de una nota de compra.
          select: {
            id: true,
            texto: true,
            createdAt: true,
            imagenMime: true,
            comentarios: {
              orderBy: { createdAt: "asc" },
              select: {
                id: true,
                texto: true,
                createdAt: true,
                userId: true,
                user: { select: { name: true, email: true } },
              },
            },
            participantes: {
              select: {
                userId: true,
                doneAt: true,
                user: { select: { name: true, email: true } },
              },
            },
          },
        },
      },
    }),
    genteDeLaSucursal(organizationId, sucursalId, cliente),
  ]);

  const pendientes: Pendiente[] = mios.map((p) => ({
    id: p.pendiente.id,
    texto: p.pendiente.texto,
    hecho: p.doneAt !== null,
    hechoEl: p.doneAt,
    creado: p.pendiente.createdAt,
    tieneImagen: p.pendiente.imagenMime !== null,
    deParteDe: p.from ? (p.from.name?.trim() || p.from.email) : null,
    conQuien: p.pendiente.participantes
      .filter((otro) => otro.userId !== userId)
      .map((otro) => ({
        nombre: otro.user.name?.trim() || otro.user.email,
        hecho: otro.doneAt !== null,
      })),
    comentarios: p.pendiente.comentarios.map((c) => ({
      id: c.id,
      autor: c.user ? (c.user.name?.trim() || c.user.email) : "Alguien que ya no esta en el sistema",
      mio: c.userId === userId,
      texto: c.texto,
      cuando: c.createdAt,
    })),
  }));

  const total = pendientes.length;
  const hechos = pendientes.filter((p) => p.hecho).length;

  return {
    pendientes,
    total,
    hechos,
    // Sin pendientes el avance es 0 y no 100: "no tienes nada" no es "ya acabaste todo", y una
    // barra llena en una lista vacia se lee como una mentira amable.
    porcentaje: total === 0 ? 0 : Math.round((hechos / total) * 100),
    gente: gente.filter((g) => g.id !== userId),
  };
}

/** Cuantos me faltan. Es el numero que puede llevar el boton del menu. */
export async function pendientesSinHacer(userId: string): Promise<number> {
  return prisma.pendienteParticipante.count({ where: { userId, doneAt: null } });
}
