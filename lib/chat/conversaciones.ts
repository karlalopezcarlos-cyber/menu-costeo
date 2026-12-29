import type { Prisma } from "@/generated/prisma/client";
import { genteDeLaSucursal, genteQueAlcanzo, type Cliente } from "@/lib/gente/sucursal";
import { prisma } from "@/lib/prisma";

/**
 * FondoChat: leer la lista de conversaciones y una conversacion.
 *
 * Solo gente de la misma sucursal, igual que los avisos y los pendientes. Un negocio no ve el
 * chat de otro y una sucursal no ve el de la de al lado.
 *
 * Dos formas de conversacion, y la diferencia esta en de donde sale quien pertenece:
 *   - el GRUPO de la sucursal: quien pertenece se CALCULA, es quien tiene acceso a esa
 *     sucursal hoy. Asi, dar de alta a alguien lo mete al grupo solo y darlo de baja lo saca,
 *     sin que nadie tenga que acordarse de tocar el chat. Si quien pertenece estuviera
 *     guardado, el dia que alguien se va se quedaria leyendo el grupo para siempre.
 *   - una DIRECTA: quien pertenece son exactamente sus dos filas de participante.
 */

/** Los mensajes se borran solos a los 90 dias. Tres cierres de periodo caben de sobra. */
export const CORTE_DE_MENSAJES_EN_DIAS = 90;

export function cortePorAntiguedad(hoy = new Date()): Date {
  return new Date(hoy.getTime() - CORTE_DE_MENSAJES_EN_DIAS * 24 * 60 * 60 * 1000);
}

export type Quien = {
  organizationId: string;
  sucursalId: string;
  userId: string;
};

export type Mensaje = {
  id: string;
  autor: string;
  mio: boolean;
  texto: string;
  cuando: Date;
  borrado: boolean;
};

export type ResumenDeConversacion = {
  id: string;
  esGrupo: boolean;
  /** Como se llama en la lista: "Todo el equipo" o el nombre de la otra persona. */
  titulo: string;
  ultimo: string | null;
  cuando: Date | null;
  sinLeer: number;
};

/**
 * Hasta donde leyo cada quien MENOS yo, para poder decir "Visto" bajo lo ultimo que escribi.
 *
 * Nace de una pregunta que se hizo sola en produccion: Gerardo le escribio a David, David no
 * contesto en dos dias, y Gerardo acabo escribiendo "no te llego?". Si le habia llegado --el
 * mensaje estaba guardado y entregado-- nada mas que David no habia abierto Fondo. Sin esto, el
 * silencio del otro se lee como una falla del sistema, y entonces la gente se sale a WhatsApp.
 *
 * Es el dato que YA se guardaba para el numerito de no leidos (`lastReadAt`), nomas visto del
 * otro lado. No cuesta un campo nuevo ni una escritura mas.
 */
export type LecturaAjena = {
  nombre: string;
  hasta: Date;
};

/** Con quien estoy hablando y cuando se le vio por ultima vez. Nulo en el grupo. */
export type DelOtroLado = {
  nombre: string;
  lastSeenAt: Date | null;
};

export type Bandeja = {
  conversaciones: ResumenDeConversacion[];
  /** Con quien mas se puede empezar: la gente de la sucursal, menos yo. */
  gente: { id: string; nombre: string; conversacionId: string | null }[];
  sinLeer: number;
};

function nombreDe(u: { name: string | null; email: string }): string {
  return u.name?.trim() || u.email;
}

/**
 * Las conversaciones que esta persona alcanza, como consulta.
 *
 * Esta escrito UNA vez y lo usan la bandeja, el numerito del menu y la puerta de acceso. Antes
 * estaba repetido y el comentario de entonces ya avisaba del riesgo: "si fueran distintos, el
 * numerito del menu diria tres y la lista enseniaria dos, y nadie sabria cual miente". Al
 * desatar las directas de la sucursal el filtro se volvio de dos ramas, y mantener dos copias
 * de dos ramas en sincronia es cuestion de tiempo.
 *
 * Las dos ramas:
 *   - el GRUPO de la sucursal que estoy mirando, que lo ve cualquiera que trabaje ahi;
 *   - mis conversaciones DIRECTAS, todas, sin importar en que sucursal este parada. Son de las
 *     dos personas, no de un local.
 */
function loQueAlcanzo(quien: Quien): Prisma.ConversacionWhereInput {
  return {
    organizationId: quien.organizationId,
    OR: [
      { esGrupo: true, sucursalId: quien.sucursalId },
      { esGrupo: false, participantes: { some: { userId: quien.userId } } },
    ],
  };
}

/**
 * Las conversaciones que esta persona puede ver, con lo ultimo que se dijo y cuanto le falta
 * por leer.
 */
export async function cargarBandeja(quien: Quien, cliente: Cliente = prisma): Promise<Bandeja> {
  const desde = cortePorAntiguedad();
  const gente = await genteQueAlcanzo(quien.organizationId, quien.userId, cliente);
  const otros = gente.filter((g) => g.id !== quien.userId);

  const crudas = await cliente.conversacion.findMany({
    where: loQueAlcanzo(quien),
    select: {
      id: true,
      esGrupo: true,
      participantes: {
        select: {
          userId: true,
          lastReadAt: true,
          user: { select: { name: true, email: true } },
        },
      },
      mensajes: {
        where: { createdAt: { gte: desde } },
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { texto: true, createdAt: true, deletedAt: true },
      },
    },
  });

  // Lo no leido de todas, en UNA consulta en vez de una por conversacion.
  const miMarca = new Map<string, Date | null>();
  for (const c of crudas) {
    const mia = c.participantes.find((p) => p.userId === quien.userId);
    miMarca.set(c.id, mia?.lastReadAt ?? null);
  }
  const porConversacion = new Map<string, number>();
  if (crudas.length > 0) {
    const conteos = await cliente.mensaje.groupBy({
      by: ["conversacionId"],
      where: {
        createdAt: { gte: desde },
        // Lo mio nunca cuenta como no leido, aunque no haya vuelto a abrir.
        NOT: { userId: quien.userId },
        OR: crudas.map((c) => {
          const marca = miMarca.get(c.id) ?? null;
          return marca
            ? { conversacionId: c.id, createdAt: { gt: marca } }
            : { conversacionId: c.id };
        }),
      },
      _count: { _all: true },
    });
    for (const fila of conteos) porConversacion.set(fila.conversacionId, fila._count._all);
  }

  const conversaciones: ResumenDeConversacion[] = crudas.map((c) => {
    const otro = c.esGrupo
      ? null
      : (c.participantes.find((p) => p.userId !== quien.userId)?.user ?? null);
    const ultimo = c.mensajes[0] ?? null;
    return {
      id: c.id,
      esGrupo: c.esGrupo,
      titulo: c.esGrupo ? "Todo el equipo" : otro ? nombreDe(otro) : "Alguien que ya no esta",
      ultimo: ultimo ? (ultimo.deletedAt ? "Mensaje borrado" : ultimo.texto) : null,
      cuando: ultimo?.createdAt ?? null,
      sinLeer: porConversacion.get(c.id) ?? 0,
    };
  });

  // Arriba lo que acaba de pasar.
  conversaciones.sort((a, b) => (b.cuando?.getTime() ?? 0) - (a.cuando?.getTime() ?? 0));

  const directaCon = new Map<string, string>();
  for (const c of crudas) {
    if (c.esGrupo) continue;
    const otro = c.participantes.find((p) => p.userId !== quien.userId);
    if (otro) directaCon.set(otro.userId, c.id);
  }

  return {
    conversaciones,
    gente: otros.map((g) => ({
      id: g.id,
      nombre: g.nombre,
      conversacionId: directaCon.get(g.id) ?? null,
    })),
    sinLeer: conversaciones.reduce((suma, c) => suma + c.sinLeer, 0),
  };
}

/**
 * Si esta persona puede ver esta conversacion, y cual es.
 *
 * Es la UNICA puerta: todo lo que se lee o se escribe pasa por aqui, asi que conocer el id de
 * una conversacion ajena no sirve de nada.
 */
export async function alcanzable(cliente: Cliente, quien: Quien, conversacionId: string) {
  const c = await cliente.conversacion.findFirst({
    where: { id: conversacionId, ...loQueAlcanzo(quien) },
    select: { id: true, esGrupo: true, participantes: { select: { userId: true } } },
  });
  if (!c) return null;

  if (c.esGrupo) {
    // El grupo lo ve quien tiene acceso a la sucursal HOY, no quien lo tenia cuando se creo.
    const gente = await genteDeLaSucursal(quien.organizationId, quien.sucursalId, cliente);
    return gente.some((g) => g.id === quien.userId) ? c : null;
  }
  return c.participantes.some((p) => p.userId === quien.userId) ? c : null;
}

/** Los mensajes de una conversacion, del mas viejo al mas nuevo. */
export async function leerConversacion(
  quien: Quien,
  conversacionId: string,
  cliente: Cliente = prisma,
): Promise<{
  error?: string;
  mensajes?: Mensaje[];
  titulo?: string;
  esGrupo?: boolean;
  lecturas?: LecturaAjena[];
  otro?: DelOtroLado | null;
}> {
  const c = await alcanzable(cliente, quien, conversacionId);
  if (!c) return { error: "Esa conversacion no existe o no es tuya." };

  const crudos = await cliente.mensaje.findMany({
    where: { conversacionId: c.id, createdAt: { gte: cortePorAntiguedad() } },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      texto: true,
      createdAt: true,
      deletedAt: true,
      userId: true,
      user: { select: { name: true, email: true } },
    },
  });

  // Los demas de esta conversacion y hasta donde leyeron. En la directa es una sola fila; en el
  // grupo son las de quienes YA lo abrieron alguna vez --pertenecer al grupo se calcula, la fila
  // solo nace al abrirlo--, asi que ahi "visto por 3" es un piso y no un censo. Se dice "Visto
  // por 3" y nunca "3 de 5" justamente por eso: un denominador que no es exacto miente mas que
  // no ponerlo.
  const otrosParticipantes = await cliente.conversacionParticipante.findMany({
    where: { conversacionId: c.id, NOT: { userId: quien.userId } },
    // `lastSeenAt` viaja en esta misma consulta y no en una propia: la presencia no vale una
    // vuelta mas a la base cada dos segundos.
    select: {
      lastReadAt: true,
      user: { select: { name: true, email: true, lastSeenAt: true } },
    },
  });

  const otroLado = c.esGrupo ? null : (otrosParticipantes[0] ?? null);

  return {
    otro: otroLado
      ? { nombre: nombreDe(otroLado.user), lastSeenAt: otroLado.user.lastSeenAt }
      : null,
    lecturas: otrosParticipantes
      .filter((p): p is typeof p & { lastReadAt: Date } => p.lastReadAt !== null)
      .map((p) => ({ nombre: nombreDe(p.user), hasta: p.lastReadAt })),
    titulo: c.esGrupo
      ? "Todo el equipo"
      : otroLado
        ? nombreDe(otroLado.user)
        : "Alguien que ya no esta",
    esGrupo: c.esGrupo,
    mensajes: crudos.map((m) => ({
      id: m.id,
      autor: m.user ? nombreDe(m.user) : "Alguien que ya no esta en el sistema",
      mio: m.userId === quien.userId,
      // Un mensaje borrado NO viaja al navegador con su texto adentro: se vacia aqui.
      texto: m.deletedAt ? "" : m.texto,
      cuando: m.createdAt,
      borrado: m.deletedAt !== null,
    })),
  };
}

/**
 * Donde esta lo que esta persona no ha leido.
 *
 * Sale aparte de cargarBandeja porque el numerito se pregunta cada pocos segundos desde el
 * menu, en toda pantalla y de toda la gente, y la bandeja entera trae de paso la lista de
 * quien trabaja en la sucursal, que para contar no sirve de nada. Devuelve null cuando no hay
 * ni una conversacion: sin eso, un OR vacio en la consulta de abajo contaria TODOS los
 * mensajes de la base.
 *
 * El filtro es el mismo que el de cargarBandeja a proposito: si fueran distintos, el numerito
 * del menu diria tres y la lista del chat enseniaria dos, y nadie sabria cual miente.
 */
async function dondeEstaLoNoLeido(
  quien: Quien,
  cliente: Cliente = prisma,
): Promise<Prisma.MensajeWhereInput | null> {
  const desde = cortePorAntiguedad();
  const mias = await cliente.conversacion.findMany({
    where: loQueAlcanzo(quien),
    select: {
      id: true,
      participantes: { where: { userId: quien.userId }, select: { lastReadAt: true } },
    },
  });
  if (mias.length === 0) return null;

  return {
    createdAt: { gte: desde },
    // Lo mio nunca cuenta como no leido, aunque no haya vuelto a abrir.
    NOT: { userId: quien.userId },
    OR: mias.map((c) => {
      const marca = c.participantes[0]?.lastReadAt ?? null;
      return marca
        ? { conversacionId: c.id, createdAt: { gt: marca } }
        : { conversacionId: c.id };
    }),
  };
}

/** Cuantos mensajes sin leer tiene, para el numerito del menu. */
export async function mensajesSinLeer(quien: Quien, cliente: Cliente = prisma): Promise<number> {
  const donde = await dondeEstaLoNoLeido(quien, cliente);
  if (!donde) return 0;
  return cliente.mensaje.count({ where: donde });
}

export type AvisoDeChat = {
  sinLeer: number;
  /** El mas nuevo de los que no ha leido, para el aviso que salta en la esquina. */
  ultimo: {
    conversacionId: string;
    autor: string;
    texto: string;
    cuando: Date;
  } | null;
};

/**
 * Lo que el menu pregunta cada pocos segundos: cuantos faltan y cual fue el ultimo.
 *
 * El conteo cuenta los borrados, igual que la bandeja. El aviso en cambio los salta: un globo
 * que dice "Mensaje borrado" no avisa de nada.
 */
export async function avisoDeMensajes(
  quien: Quien,
  cliente: Cliente = prisma,
): Promise<AvisoDeChat> {
  const donde = await dondeEstaLoNoLeido(quien, cliente);
  if (!donde) return { sinLeer: 0, ultimo: null };

  const [sinLeer, ultimo] = await Promise.all([
    cliente.mensaje.count({ where: donde }),
    cliente.mensaje.findFirst({
      where: { ...donde, deletedAt: null },
      orderBy: { createdAt: "desc" },
      select: {
        conversacionId: true,
        texto: true,
        createdAt: true,
        user: { select: { name: true, email: true } },
      },
    }),
  ]);

  return {
    sinLeer,
    ultimo: ultimo
      ? {
          conversacionId: ultimo.conversacionId,
          autor: ultimo.user ? nombreDe(ultimo.user) : "Alguien que ya no esta en el sistema",
          texto: ultimo.texto,
          cuando: ultimo.createdAt,
        }
      : null,
  };
}
