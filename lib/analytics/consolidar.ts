/**
 * Que los dias cerrados entren solos.
 *
 * No hay nada corriendo en la madrugada, a proposito: un robot nocturno se cae en silencio y
 * nadie se entera hasta que falta una semana de ventas. Esto se dispara cuando alguien entra a
 * Fondo. Si nadie entra, no hacia falta; y en cuanto alguien entra, ya esta.
 *
 * La regla que manda sobre todas las demas: **un dia que ya tiene ventas en Fondo no se toca**.
 * Cargar un dia encima reemplaza lo que hubiera --asi funciona la carga de ventas, y esta bien
 * que asi sea cuando alguien lo pide a mano-- pero hacerlo solo, sin que nadie lo pida, seria
 * pisar en silencio lo que se capturo a mano. Esos dias se dejan para el boton.
 */

import { prisma } from "@/lib/prisma";
import { bajarDias } from "@/lib/analytics/descargar";
import { cargarDescarga } from "@/lib/analytics/cargar";
import { todayDateInputValue } from "@/lib/date-inputs";

/** Cuantos dias hacia atras se miran. Mas que esto ya no es "se me paso", es rehacer historia. */
export const VENTANA_DE_DIAS = 7;

/** Cuanto vale el permiso antes de darse por abandonado. */
export const CADUCIDAD_DEL_PERMISO_MIN = 10;

/**
 * Los dias de la ventana, del mas viejo al mas nuevo, sin incluir hoy.
 *
 * Hoy nunca entra: todavia esta corriendo y lo provisional no se carga. Para eso esta Refrescar.
 */
export function ventanaDeDias(hoyEnMexico: string, dias = VENTANA_DE_DIAS): string[] {
  const [a, m, d] = hoyEnMexico.split("-").map(Number);
  const salida: string[] = [];
  for (let i = dias; i >= 1; i--) {
    salida.push(new Date(Date.UTC(a, m - 1, d - i)).toISOString().slice(0, 10));
  }
  return salida;
}

export interface DiaPorHacer {
  sucursalId: string;
  fecha: string;
  /** Ya esta bajado y firme: solo falta convertirlo en ventas. */
  soloCargar: boolean;
}

/**
 * Decide que hacer con cada dia de la ventana, para cada sucursal conectada.
 *
 * Separado del trabajo en si para poder comprobarlo: es donde vive el criterio, y equivocarse
 * aqui significa pisar ventas buenas o no cargar nunca las que faltan.
 */
export function queFaltaPorHacer(
  dias: string[],
  sucursales: string[],
  yaConVentas: Set<string>,
  descargas: Map<string, { firme: boolean; procesada: boolean; conError: boolean }>,
  desde: string | null,
): DiaPorHacer[] {
  const pendientes: DiaPorHacer[] = [];
  for (const sucursalId of sucursales) {
    for (const fecha of dias) {
      // Antes de que existiera la conexion no hay nada que consolidar.
      if (desde && fecha < desde) continue;
      // Ya hay ventas capturadas de ese dia: es de alguien mas, no se pisa solo.
      if (yaConVentas.has(`${sucursalId}|${fecha}`)) continue;

      const d = descargas.get(`${sucursalId}|${fecha}`);
      if (!d) {
        pendientes.push({ sucursalId, fecha, soloCargar: false });
        continue;
      }
      // Bajado con error: se vuelve a intentar completo.
      if (d.conError) {
        pendientes.push({ sucursalId, fecha, soloCargar: false });
        continue;
      }
      // Bajado mientras el dia corria: hay que volver a bajarlo ya cerrado.
      if (!d.firme) {
        pendientes.push({ sucursalId, fecha, soloCargar: false });
        continue;
      }
      // Firme pero nunca convertido en ventas.
      if (!d.procesada) pendientes.push({ sucursalId, fecha, soloCargar: true });
    }
  }
  return pendientes;
}

export interface ResumenDeConsolidacion {
  intentados: number;
  cargados: number;
  pendientesDeReceta: number;
  errores: string[];
  /** No se hizo nada porque otro proceso ya andaba en eso, o no habia nada que hacer. */
  omitido?: string;
}

/**
 * Pone al dia lo que falte. Se le llama al entrar a Fondo y no debe estorbar: cualquier falla
 * se devuelve, nunca se avienta.
 */
export async function consolidar(organizationId: string): Promise<ResumenDeConsolidacion> {
  const vacio = { intentados: 0, cargados: 0, pendientesDeReceta: 0, errores: [] };

  const conexion = await prisma.analyticsConexion.findUnique({
    where: { organizationId },
    select: {
      id: true,
      activa: true,
      createdAt: true,
      consolidadoHasta: true,
      empresas: { select: { sucursalId: true } },
    },
  });
  if (!conexion || !conexion.activa || conexion.empresas.length === 0) {
    return { ...vacio, omitido: "sin conexion" };
  }

  const hoy = todayDateInputValue();
  const dias = ventanaDeDias(hoy);
  const sucursales = conexion.empresas.map((e) => e.sucursalId);
  const desdeIso = conexion.createdAt.toISOString().slice(0, 10);

  // Si ya se consolido hasta el ultimo dia cerrado, no hay nada que mirar y no se toma permiso
  // ni se consulta nada mas. Es el camino normal y tiene que salir barato.
  const ultimoCerrado = dias[dias.length - 1];
  if (conexion.consolidadoHasta?.toISOString().slice(0, 10) === ultimoCerrado) {
    return { ...vacio, omitido: "al dia" };
  }

  const primero = new Date(`${dias[0]}T00:00:00.000Z`);
  const ultimo = new Date(`${ultimoCerrado}T00:00:00.000Z`);

  const [conVentas, yaBajados] = await Promise.all([
    prisma.dailySale.findMany({
      where: { sucursalId: { in: sucursales }, date: { gte: primero, lte: ultimo } },
      select: { sucursalId: true, date: true },
      distinct: ["sucursalId", "date"],
    }),
    prisma.analyticsDescarga.findMany({
      where: { sucursalId: { in: sucursales }, fecha: { gte: primero, lte: ultimo } },
      select: { sucursalId: true, fecha: true, firme: true, estado: true },
    }),
  ]);

  const yaConVentas = new Set(
    conVentas.map((v) => `${v.sucursalId}|${v.date.toISOString().slice(0, 10)}`),
  );
  const descargas = new Map(
    yaBajados.map((d) => [
      `${d.sucursalId}|${d.fecha.toISOString().slice(0, 10)}`,
      {
        firme: d.firme,
        procesada: d.estado === "PROCESADA",
        conError: d.estado === "ERROR",
      },
    ]),
  );

  const porHacer = queFaltaPorHacer(dias, sucursales, yaConVentas, descargas, desdeIso);
  if (porHacer.length === 0) {
    await prisma.analyticsConexion.update({
      where: { id: conexion.id },
      data: { consolidadoHasta: ultimo },
    });
    return { ...vacio, omitido: "nada que hacer" };
  }

  // El permiso se toma con un update condicional, no leyendo y luego escribiendo: entre leer y
  // escribir caben las dos peticiones y las dos creerian que les toca.
  const vencido = new Date(Date.now() - CADUCIDAD_DEL_PERMISO_MIN * 60_000);
  const tomado = await prisma.analyticsConexion.updateMany({
    where: {
      id: conexion.id,
      OR: [{ consolidandoDesde: null }, { consolidandoDesde: { lt: vencido } }],
    },
    data: { consolidandoDesde: new Date() },
  });
  if (tomado.count === 0) return { ...vacio, omitido: "ya hay otra corriendo" };

  const resumen: ResumenDeConsolidacion = {
    intentados: porHacer.length,
    cargados: 0,
    pendientesDeReceta: 0,
    errores: [],
  };

  try {
    // Se baja agrupando por sucursal para entrar al portal una sola vez por tanda.
    for (const sucursalId of sucursales) {
      const mios = porHacer.filter((p) => p.sucursalId === sucursalId);
      const porBajar = mios.filter((p) => !p.soloCargar);
      if (porBajar.length > 0) {
        const { error } = await bajarDias(
          prisma,
          organizationId,
          porBajar.map((p) => ({ fecha: new Date(`${p.fecha}T00:00:00.000Z`), firme: true })),
          sucursalId,
        );
        if (error) {
          resumen.errores.push(error);
          continue;
        }
      }

      for (const p of mios) {
        const descarga = await prisma.analyticsDescarga.findUnique({
          where: {
            sucursalId_fecha: {
              sucursalId,
              fecha: new Date(`${p.fecha}T00:00:00.000Z`),
            },
          },
          select: { id: true, estado: true, renglones: true },
        });
        // Un dia sin ventas --cerrado por descanso-- se baja vacio y no hay nada que cargar.
        if (!descarga || descarga.estado === "ERROR" || descarga.renglones === 0) continue;

        const r = await cargarDescarga(descarga.id, null);
        if (r.error) resumen.errores.push(`${p.fecha}: ${r.error}`);
        else {
          resumen.cargados += 1;
          resumen.pendientesDeReceta += r.pendientes ?? 0;
        }
      }
    }

    // Solo se marca el avance si nada fallo. Con un error de por medio, la proxima entrada
    // vuelve a intentar los dias que quedaron pendientes en vez de darlos por vistos.
    if (resumen.errores.length === 0) {
      await prisma.analyticsConexion.update({
        where: { id: conexion.id },
        data: { consolidadoHasta: ultimo },
      });
    }
  } finally {
    await prisma.analyticsConexion.update({
      where: { id: conexion.id },
      data: { consolidandoDesde: null },
    });
  }

  return resumen;
}

/** Cuanto vale lo bajado de hoy antes de considerarse viejo. */
export const FRESCURA_MIN = 15;

export interface ResultadoDeRefresco {
  /** Se trajo algo nuevo: la pantalla que llamo deberia volver a dibujarse. */
  actualizado: boolean;
  motivo: "al dia" | "sin conexion" | "ocupado" | "refrescado" | "fallo";
}

/**
 * Refresca lo que va del dia, pero solo si ya esta viejo.
 *
 * Esto lo llaman las pantallas donde se miran numeros del dia corriendo. Es bajo demanda --si
 * nadie mira, no se baja nada-- pero sin depender de que alguien se acuerde de picar un boton,
 * que era lo que dejaba vacia la columna de "queda ahorita".
 *
 * El dia de hoy nunca se marca firme ni se carga como venta: sigue siendo provisional hasta que
 * cierre y lo tome la consolidacion.
 */
export async function refrescarHoySiHaceFalta(
  organizationId: string,
  sucursalId: string,
): Promise<ResultadoDeRefresco> {
  const conexion = await prisma.analyticsConexion.findUnique({
    where: { organizationId },
    select: { id: true, activa: true, empresas: { where: { sucursalId }, select: { id: true } } },
  });
  if (!conexion || !conexion.activa || conexion.empresas.length === 0) {
    return { actualizado: false, motivo: "sin conexion" };
  }

  const hoy = todayDateInputValue();
  const fecha = new Date(`${hoy}T00:00:00.000Z`);
  const descarga = await prisma.analyticsDescarga.findUnique({
    where: { sucursalId_fecha: { sucursalId, fecha } },
    select: { bajadaEn: true, estado: true },
  });

  // Ya cargado como venta: el dia dejo de ser provisional y no hay nada que refrescar.
  if (descarga?.estado === "PROCESADA") return { actualizado: false, motivo: "al dia" };

  const viejo = Date.now() - FRESCURA_MIN * 60_000;
  if (descarga && descarga.bajadaEn.getTime() > viejo) {
    return { actualizado: false, motivo: "al dia" };
  }

  // Mismo permiso que la consolidacion: lo que se cuida es el portal de otro, no la tabla.
  const vencido = new Date(Date.now() - CADUCIDAD_DEL_PERMISO_MIN * 60_000);
  const tomado = await prisma.analyticsConexion.updateMany({
    where: {
      id: conexion.id,
      OR: [{ consolidandoDesde: null }, { consolidandoDesde: { lt: vencido } }],
    },
    data: { consolidandoDesde: new Date() },
  });
  if (tomado.count === 0) return { actualizado: false, motivo: "ocupado" };

  try {
    const { error } = await bajarDias(prisma, organizationId, [{ fecha, firme: false }], sucursalId);
    return error
      ? { actualizado: false, motivo: "fallo" }
      : { actualizado: true, motivo: "refrescado" };
  } finally {
    await prisma.analyticsConexion.update({
      where: { id: conexion.id },
      data: { consolidandoDesde: null },
    });
  }
}
