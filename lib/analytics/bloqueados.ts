/**
 * Los dias que el Soft tenia y Fondo no bajo, porque ese dia ya traia ventas.
 *
 * El consolidador tiene una regla a proposito: un dia que ya tiene ventas no se pisa solo, para
 * que un proceso automatico no borre en silencio lo que alguien capturo a mano. Esa regla es
 * buena y no se toca aqui. Lo que faltaba era que se NOTARA.
 *
 * Hasta hoy el dia se saltaba callado, y eso tiene un costo que solo se ve tarde: un archivo
 * subido con la fecha equivocada le tapa la puerta a la venta de verdad, el consolidador pasa de
 * largo cada vez que alguien entra, y cuando la ventana de siete dias se acaba, el dia bueno ya
 * no se baja nunca. Paso en VILLASUR el 30 de diciembre de 2026: un catalogo de recetas subido
 * como venta se quedo seis dias sentado encima del dia real.
 *
 * Que un dia salga aqui no significa que este mal. Capturar a mano es legitimo y hay dias que
 * nunca van a venir del Soft. Lo que este aviso dice es "esto no viene del Soft", y quien lo lea
 * sabe si eso era lo que queria.
 */

import { prisma } from "@/lib/prisma";
import type { Cliente } from "@/lib/gente/sucursal";
import { ventanaDeDias } from "@/lib/analytics/consolidar";

export interface DiaBloqueado {
  /** aaaa-mm-dd */
  fecha: string;
  /** Cuantos renglones de venta tiene Fondo ese dia. */
  platillos: number;
  /** Lo que suman, con impuestos, igual que se ve en Ventas. */
  importe: number;
  /** Lo que se alcanzo a bajar del Soft, cuando hay algo. Nulo si nunca se bajo. */
  enElSoft: { renglones: number; total: number; firme: boolean } | null;
}

export interface VentasDeUnDia {
  platillos: number;
  importe: number;
}

export interface DescargaDeUnDia {
  procesada: boolean;
  renglones: number;
  total: number;
  firme: boolean;
}

/**
 * El criterio, separado de la consulta para poder comprobarlo.
 *
 * La senal no es `source` de la venta: lo que baja del Soft se carga por la misma pieza que un
 * archivo subido a mano --a proposito, para heredar los candados y las equivalencias-- asi que
 * las dos cosas quedan marcadas igual. Lo que si distingue es la descarga: un dia que entro por
 * el Soft dejo su descarga en PROCESADA. Si hay ventas y no hay descarga procesada, esas ventas
 * entraron por otro lado.
 */
export function cualesNoSeBajaron(
  dias: string[],
  ventas: Map<string, VentasDeUnDia>,
  descargas: Map<string, DescargaDeUnDia>,
  desde: string | null,
): DiaBloqueado[] {
  const salida: DiaBloqueado[] = [];
  for (const fecha of dias) {
    // Antes de que existiera la conexion nadie esperaba que el Soft trajera nada.
    if (desde && fecha < desde) continue;

    const mias = ventas.get(fecha);
    if (!mias || mias.platillos === 0) continue;

    const d = descargas.get(fecha);
    if (d?.procesada) continue;

    salida.push({
      fecha,
      platillos: mias.platillos,
      importe: mias.importe,
      enElSoft: d ? { renglones: d.renglones, total: d.total, firme: d.firme } : null,
    });
  }
  return salida;
}

/**
 * Los dias bloqueados de una sucursal, mirando la misma ventana que mira el consolidador.
 *
 * Se mira la misma ventana a proposito: avisar de un dia que el consolidador ya ni voltea a ver
 * seria darle a alguien un problema sin la manera de arreglarlo solo.
 */
export async function diasQueNoSeBajaron(
  sucursalId: string,
  hoyEnMexico: string,
  cliente: Cliente = prisma,
): Promise<DiaBloqueado[]> {
  const empresa = await cliente.analyticsEmpresa.findUnique({
    where: { sucursalId },
    select: { conexion: { select: { activa: true, createdAt: true } } },
  });
  if (!empresa || !empresa.conexion.activa) return [];

  const dias = ventanaDeDias(hoyEnMexico);
  if (dias.length === 0) return [];

  const primero = new Date(`${dias[0]}T00:00:00.000Z`);
  const ultimo = new Date(`${dias[dias.length - 1]}T00:00:00.000Z`);

  const [ventas, descargas] = await Promise.all([
    cliente.dailySale.findMany({
      where: { sucursalId, date: { gte: primero, lte: ultimo } },
      select: { date: true, quantitySold: true, unitPrice: true },
    }),
    cliente.analyticsDescarga.findMany({
      where: { sucursalId, fecha: { gte: primero, lte: ultimo } },
      select: { fecha: true, estado: true, renglones: true, total: true, firme: true },
    }),
  ]);

  const porDia = new Map<string, VentasDeUnDia>();
  for (const v of ventas) {
    const k = v.date.toISOString().slice(0, 10);
    const d = porDia.get(k) ?? { platillos: 0, importe: 0 };
    d.platillos += 1;
    d.importe += Number(v.quantitySold) * Number(v.unitPrice);
    porDia.set(k, d);
  }

  const bajadas = new Map<string, DescargaDeUnDia>(
    descargas.map((d) => [
      d.fecha.toISOString().slice(0, 10),
      {
        procesada: d.estado === "PROCESADA",
        renglones: d.renglones,
        total: Number(d.total),
        firme: d.firme,
      },
    ]),
  );

  return cualesNoSeBajaron(
    dias,
    porDia,
    bajadas,
    empresa.conexion.createdAt.toISOString().slice(0, 10),
  );
}
