/**
 * Convertir lo bajado de Analytics en ventas de Fondo.
 *
 * Esto NO reimplementa la carga de ventas. Arma un lote igual al de un archivo subido a mano y
 * se lo entrega a `processBatchRows`, que es la misma pieza que lleva anios cargando ventas.
 * Asi se heredan gratis, y sin poder quedar desincronizadas, cosas que ya estaban resueltas:
 * las equivalencias por nombre, la pantalla de pendientes, los candados de periodo cerrado y de
 * dia ya depositado, el promedio ponderado cuando dos nombres caen en la misma receta, y que
 * volver a cargar un dia lo reemplace en vez de apilarse.
 *
 * El precio que se guarda es el unitario CON impuestos (total / unidades), porque es con lo que
 * trabaja el resto de Fondo: "el precio de venta capturado es el de la carta y trae IVA".
 *
 * Los renglones en $0.00 --los componentes de las promociones-- entran igual. Su dinero es cero
 * y no mueven el estado de resultados, pero su cantidad si descuenta inventario en cuanto esas
 * recetas tengan ingredientes. Esa es justamente la division que se decidio: el dinero sale de
 * la promocion, el inventario de sus pedazos.
 */

import { prisma } from "@/lib/prisma";
import { processBatchRows } from "@/lib/import-processing";
import type { FilaDeReporte } from "@/lib/analytics/portal";

/** Los encabezados del lote que se arma. Son internos: nadie los teclea. */
export const COLUMNAS = {
  clave: "Clave",
  nombre: "Descripcion",
  cantidad: "Unidades",
  precio: "Precio unitario",
} as const;

export interface RenglonCargable {
  clave: string;
  nombre: string;
  cantidad: number;
  /** Unitario con impuestos. 0 cuando el renglon viene en $0.00 o sin unidades. */
  precioUnitario: number;
}

/**
 * Pasa las filas del reporte a renglones con precio unitario.
 *
 * Se parte el total entre las unidades porque el reporte da el importe de la linea y Fondo
 * guarda el precio de cada pieza. Un renglon sin unidades se queda en cero en vez de tronar:
 * dividir entre cero daria Infinity y eso acabaria guardado como un precio.
 */
export function filasComoRenglones(filas: FilaDeReporte[]): RenglonCargable[] {
  return filas.map((f) => ({
    clave: f.clave,
    nombre: f.descripcion,
    cantidad: f.unidades,
    precioUnitario: f.unidades === 0 ? 0 : Math.round((f.total / f.unidades) * 100) / 100,
  }));
}

/**
 * Lo que se pierde al redondear el precio unitario a dos decimales.
 *
 * Con precios de carta normalmente da cero, pero no se da por hecho: si un dia una linea no se
 * divide parejo, es mejor que el aviso lo diga a que el total quede corto sin explicacion.
 */
export function desviacionPorRedondeo(filas: FilaDeReporte[]): number {
  const renglones = filasComoRenglones(filas);
  const reconstruido = renglones.reduce((s, r) => s + r.cantidad * r.precioUnitario, 0);
  const real = filas.reduce((s, f) => s + f.total, 0);
  return Math.round((reconstruido - real) * 100) / 100;
}

export interface ResultadoDeCarga {
  error?: string;
  cargados?: number;
  pendientes?: number;
  dineroCargado?: number;
  dineroPendiente?: number;
  desviacion?: number;
}

/**
 * Carga un dia ya bajado.
 *
 * Devuelve el error en vez de aventarlo: Next le borra el mensaje a lo que se avienta desde un
 * server action en produccion, y aqui el mensaje es justo lo util.
 */
export async function cargarDescarga(
  descargaId: string,
  usuarioId: string | null,
): Promise<ResultadoDeCarga> {
  const descarga = await prisma.analyticsDescarga.findUnique({
    where: { id: descargaId },
    select: {
      id: true,
      organizationId: true,
      sucursalId: true,
      fecha: true,
      firme: true,
      estado: true,
      filas: true,
    },
  });
  if (!descarga) return { error: "No se encontro ese dia bajado." };
  if (descarga.estado === "ERROR") {
    return { error: "Ese dia se bajo con error. Vuelve a bajarlo antes de cargarlo." };
  }

  const filas = descarga.filas as unknown as FilaDeReporte[];
  if (!Array.isArray(filas) || filas.length === 0) {
    return { error: "Ese dia no trae ningun renglon que cargar." };
  }

  const renglones = filasComoRenglones(filas);
  const headers = [COLUMNAS.clave, COLUMNAS.nombre, COLUMNAS.cantidad, COLUMNAS.precio];
  const rawRows = renglones.map((r) => [
    r.clave,
    r.nombre,
    String(r.cantidad),
    String(r.precioUnitario),
  ]);

  const dia = descarga.fecha.toISOString().slice(0, 10);
  const lote = await prisma.importBatch.create({
    data: {
      organizationId: descarga.organizationId,
      sucursalId: descarga.sucursalId,
      // Queda escrito de donde salio este dia. En la bitacora se distingue de un archivo.
      fileName: `Soft Restaurant Admin — ${dia}`,
      headers,
      rawRows,
      uploadedByUserId: usuarioId,
    },
  });

  const { rowsMatched, rowsPending, error } = await processBatchRows(
    descarga.organizationId,
    descarga.sucursalId,
    lote.id,
    headers,
    rawRows,
    {
      // El reporte es de un solo dia y no repite la fecha en cada renglon.
      fechaFija: descarga.fecha,
      nameHeader: COLUMNAS.nombre,
      qtyHeader: COLUMNAS.cantidad,
      priceHeader: COLUMNAS.precio,
    },
  );

  // Periodo cerrado o dia ya depositado: no se guardo nada. El lote vacio se quita para no
  // dejar basura que despues confunda en la bitacora.
  if (error) {
    await prisma.importBatch.delete({ where: { id: lote.id } });
    return { error };
  }

  await prisma.importBatch.update({
    where: { id: lote.id },
    data: {
      status: "PROCESSED",
      columnMapping: {
        origen: "analytics",
        fechaFija: dia,
        nameHeader: COLUMNAS.nombre,
        qtyHeader: COLUMNAS.cantidad,
        priceHeader: COLUMNAS.precio,
      },
      rowsTotal: rawRows.length,
      rowsMatched,
      rowsPending,
    },
  });

  await prisma.analyticsDescarga.update({
    where: { id: descarga.id },
    data: { estado: "PROCESADA" },
  });

  // Cuanto dinero quedo cargado y cuanto se quedo esperando una receta. La resta es lo que le
  // falta al estado de resultados, y decirla evita que un total corto se lea como un error.
  const pendientes = await prisma.importRow.findMany({
    where: { importBatchId: lote.id, status: "PENDING" },
    select: { quantitySold: true, unitPrice: true },
  });
  const dineroPendiente = pendientes.reduce(
    (s, r) => s + Number(r.quantitySold) * Number(r.unitPrice),
    0,
  );
  const dineroTotal = filas.reduce((s, f) => s + f.total, 0);

  return {
    cargados: rowsMatched,
    pendientes: rowsPending,
    dineroCargado: Math.round((dineroTotal - dineroPendiente) * 100) / 100,
    dineroPendiente: Math.round(dineroPendiente * 100) / 100,
    desviacion: desviacionPorRedondeo(filas),
  };
}
