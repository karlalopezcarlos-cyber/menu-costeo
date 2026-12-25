import { Prisma } from "@/generated/prisma/client";
import { descifrar } from "./cifrado";
import { bajarPopularidad, entrar, ErrorDePortal, type FilaDeReporte, type Sesion } from "./portal";

type Cliente = Prisma.TransactionClient | typeof import("@/lib/prisma").prisma;

/**
 * Bajar un dia de ventas de Analytics y guardarlo.
 *
 * Lo que se guarda son los renglones tal como vinieron, sin convertirlos en nada todavia. Es la
 * misma decision que con el punto de venta: primero guardar, despues entender. Si manana leemos
 * mal un impuesto, el original sigue aqui.
 *
 * `firme` es lo que distingue mirar de contabilizar. Mientras el dia corre hay cuentas abiertas,
 * descuentos sin aplicar y cancelaciones por venir: eso entra como provisional, sirve para ver
 * como va el dia, y NO toca inventario ni el estado de resultados. Una vez que el dia cerro, se
 * vuelve a bajar como firme y ese numero ya no se mueve.
 */

export interface Resultado {
  sucursalId: string;
  fecha: Date;
  firme: boolean;
  renglones: number;
  total: number;
  /** En espanol, para ensenarselo a quien le pico a Refrescar. */
  error?: string;
}

/** Medianoche UTC del dia, que es como se guarda la columna DATE. */
export function soloElDia(fecha: Date): Date {
  return new Date(Date.UTC(fecha.getUTCFullYear(), fecha.getUTCMonth(), fecha.getUTCDate()));
}

/**
 * Guarda lo bajado. Un renglon por sucursal y dia: volver a bajar el mismo dia lo reemplaza,
 * y asi el provisional de la tarde se convierte en el firme de la noche sin duplicar nada.
 *
 * Un dia que ya quedo firme no se pisa con un provisional. Sin este candado, alguien que le
 * picara a Refrescar con la fecha de ayer puesta convertiria un numero cerrado en uno a medias.
 */
export async function guardarDescarga(
  cliente: Cliente,
  datos: {
    organizationId: string;
    conexionId: string;
    sucursalId: string;
    fecha: Date;
    firme: boolean;
    filas: FilaDeReporte[];
  },
): Promise<Resultado> {
  const fecha = soloElDia(datos.fecha);
  const total = datos.filas.reduce((suma, f) => suma + f.total, 0);

  const yaEstaba = await cliente.analyticsDescarga.findUnique({
    where: { sucursalId_fecha: { sucursalId: datos.sucursalId, fecha } },
    select: { id: true, firme: true, renglones: true, total: true },
  });

  if (yaEstaba?.firme && !datos.firme) {
    return {
      sucursalId: datos.sucursalId,
      fecha,
      firme: true,
      renglones: yaEstaba.renglones,
      total: Number(yaEstaba.total),
    };
  }

  const guardado = await cliente.analyticsDescarga.upsert({
    where: { sucursalId_fecha: { sucursalId: datos.sucursalId, fecha } },
    create: {
      organizationId: datos.organizationId,
      conexionId: datos.conexionId,
      sucursalId: datos.sucursalId,
      fecha,
      firme: datos.firme,
      filas: datos.filas as unknown as Prisma.InputJsonValue,
      renglones: datos.filas.length,
      total: new Prisma.Decimal(total.toFixed(2)),
      estado: "BAJADA",
      detalle: null,
    },
    update: {
      firme: datos.firme,
      filas: datos.filas as unknown as Prisma.InputJsonValue,
      renglones: datos.filas.length,
      total: new Prisma.Decimal(total.toFixed(2)),
      estado: "BAJADA",
      detalle: null,
      bajadaEn: new Date(),
    },
    select: { renglones: true, total: true, firme: true },
  });

  return {
    sucursalId: datos.sucursalId,
    fecha,
    firme: guardado.firme,
    renglones: guardado.renglones,
    total: Number(guardado.total),
  };
}

/** Deja anotado que un dia no se pudo bajar, sin borrar lo que ya hubiera de ese dia. */
export async function anotarFallo(
  cliente: Cliente,
  datos: {
    organizationId: string;
    conexionId: string;
    sucursalId: string;
    fecha: Date;
    motivo: string;
  },
): Promise<void> {
  const fecha = soloElDia(datos.fecha);
  const yaEstaba = await cliente.analyticsDescarga.findUnique({
    where: { sucursalId_fecha: { sucursalId: datos.sucursalId, fecha } },
    select: { id: true },
  });

  if (yaEstaba) {
    // Se conserva lo bajado antes: un intento fallido no puede borrar un dia que ya estaba bien.
    await cliente.analyticsDescarga.update({
      where: { id: yaEstaba.id },
      data: { estado: "ERROR", detalle: datos.motivo },
    });
    return;
  }

  await cliente.analyticsDescarga.create({
    data: {
      organizationId: datos.organizationId,
      conexionId: datos.conexionId,
      sucursalId: datos.sucursalId,
      fecha,
      firme: false,
      filas: [],
      renglones: 0,
      total: new Prisma.Decimal(0),
      estado: "ERROR",
      detalle: datos.motivo,
    },
  });
}

/**
 * Baja uno o varios dias para las sucursales que tengan empresa asignada.
 *
 * Entra al portal UNA vez y reutiliza la sesion para todas las sucursales y todos los dias: son
 * datos de alguien mas y no hay por que tocarle la puerta de mas.
 */
export async function bajarDias(
  cliente: Cliente,
  organizationId: string,
  dias: { fecha: Date; firme: boolean }[],
  soloSucursalId?: string,
): Promise<{ resultados: Resultado[]; error?: string }> {
  const conexion = await cliente.analyticsConexion.findUnique({
    where: { organizationId },
    select: {
      id: true,
      correo: true,
      claveCifrada: true,
      activa: true,
      empresas: {
        where: soloSucursalId ? { sucursalId: soloSucursalId } : undefined,
        select: { sucursalId: true, idEmpresa: true },
      },
    },
  });

  if (!conexion) return { resultados: [], error: "No hay conexion con Soft Restaurant Admin." };
  if (!conexion.activa) return { resultados: [], error: "La conexion esta apagada." };
  if (conexion.empresas.length === 0) {
    return { resultados: [], error: "Ninguna sucursal tiene asignada su empresa de Analytics." };
  }

  let sesion: Sesion;
  try {
    sesion = await entrar(conexion.correo, descifrar(conexion.claveCifrada));
  } catch (e) {
    const motivo = e instanceof Error ? e.message : "No se pudo entrar a Soft Restaurant.";
    await cliente.analyticsConexion.update({
      where: { id: conexion.id },
      data: { ultimoError: motivo },
    });
    return { resultados: [], error: motivo };
  }

  await cliente.analyticsConexion.update({
    where: { id: conexion.id },
    data: { ultimaEntradaEn: new Date(), ultimoError: null },
  });

  const resultados: Resultado[] = [];
  for (const dia of dias) {
    for (const empresa of conexion.empresas) {
      try {
        const filas = await bajarPopularidad(sesion, empresa.idEmpresa, dia.fecha, dia.fecha);
        resultados.push(
          await guardarDescarga(cliente, {
            organizationId,
            conexionId: conexion.id,
            sucursalId: empresa.sucursalId,
            fecha: dia.fecha,
            firme: dia.firme,
            filas,
          }),
        );
      } catch (e) {
        const motivo =
          e instanceof ErrorDePortal || e instanceof Error
            ? e.message
            : "No se pudo bajar el dia.";
        await anotarFallo(cliente, {
          organizationId,
          conexionId: conexion.id,
          sucursalId: empresa.sucursalId,
          fecha: dia.fecha,
          motivo,
        });
        resultados.push({
          sucursalId: empresa.sucursalId,
          fecha: soloElDia(dia.fecha),
          firme: false,
          renglones: 0,
          total: 0,
          error: motivo,
        });
      }
    }
  }

  return { resultados };
}
