import Link from "next/link";
import { requireSucursalContext } from "@/lib/tenant";
import {
  cargarPendientesDeVincular,
  contarNombresPendientes,
} from "@/lib/ventas/pendientes";
import { formatDateTime, formatMoney } from "@/lib/format";
import DescartarArchivo from "./DescartarArchivo";

function dia(d: Date): string {
  return d.toLocaleDateString("es-MX", { timeZone: "UTC" });
}

export default async function PendientesDeVincularPage() {
  const user = await requireSucursalContext();
  const [archivos, totalNombres] = await Promise.all([
    cargarPendientesDeVincular(user.sucursalId),
    // El total NO es la suma de los archivos: un mismo nombre puede estar pendiente en dos, y
    // resolverlo una vez lo arregla en los dos --`linkRowToRecipe` alcanza a todos los renglones
    // de ese nombre en la sucursal, no solo a los del archivo que se esta mirando--. Sumando
    // saldria 2 decisiones donde hay 1, y el numero de arriba dejaria de cuadrar con el del
    // boton, que siempre conto nombres distintos. Se pregunta de la misma fuente que el boton
    // para que nunca puedan decir cosas distintas.
    contarNombresPendientes(user.sucursalId),
  ]);

  const totalImporte = archivos.reduce((suma, a) => suma + a.importe, 0);
  const sumaPorArchivo = archivos.reduce((suma, a) => suma + a.nombres, 0);
  const hayRepetidos = sumaPorArchivo > totalNombres;

  return (
    <div className="max-w-4xl space-y-6">
      <div className="border-b border-neutral-200 pb-5">
        <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-brand-500">
          Ventas
        </p>
        <h1 className="mt-1.5 text-2xl font-semibold tracking-tight text-neutral-900">
          Pendientes de vincular
        </h1>
        <p className="mt-1 max-w-3xl text-sm text-neutral-500">
          Nombres que llegaron en un archivo de ventas y no coinciden con ninguna receta. Mientras
          sigan aqui, ese dinero no esta en ningun lado: ni en las ventas del dia, ni en el costo
          de ventas, ni descontando inventario.
        </p>
        <Link
          href="/sales"
          className="mt-3 inline-block text-sm font-medium text-neutral-500 transition-colors hover:text-brand-600"
        >
          ← Volver a ventas
        </Link>
      </div>

      {archivos.length === 0 ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-5">
          <p className="text-base font-semibold text-emerald-900">No hay nada esperando</p>
          <p className="mt-1 text-sm text-emerald-800">
            Todos los archivos de ventas de esta sucursal quedaron reconocidos por completo.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
            <Link href="/sales/aliases" className="text-emerald-900 underline">
              Ver las vinculaciones
            </Link>
            <Link href="/sales/import" className="text-emerald-900 underline">
              Importar un archivo
            </Link>
          </div>
        </div>
      ) : (
        <>
          <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
            <strong className="font-semibold">
              {totalNombres} {totalNombres === 1 ? "nombre" : "nombres"}
            </strong>{" "}
            en {archivos.length} {archivos.length === 1 ? "archivo" : "archivos"} ·{" "}
            <strong className="font-semibold">{formatMoney(totalImporte)}</strong> sin contar.
            {hayRepetidos && (
              <>
                {" "}
                {sumaPorArchivo - totalNombres}{" "}
                {sumaPorArchivo - totalNombres === 1
                  ? "de ellos esta repetido"
                  : "de ellos estan repetidos"}{" "}
                en mas de un archivo: resolverlos una vez los arregla en todos.
              </>
            )}
          </p>

          <ul className="space-y-3">
            {archivos.map((archivo) => (
              <li
                key={archivo.batchId}
                className="rounded-xl border border-neutral-200 bg-white p-4 shadow-sm"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-medium text-neutral-900">{archivo.fileName}</p>
                    <p className="mt-0.5 text-xs text-neutral-400">
                      Subido {formatDateTime(archivo.subidoEn)}
                      {archivo.subidoPor ? ` por ${archivo.subidoPor}` : " automaticamente"}
                    </p>
                  </div>
                  <p className="text-right text-sm">
                    <strong className="block text-base font-semibold text-amber-700">
                      {formatMoney(archivo.importe)}
                    </strong>
                    <span className="text-xs text-neutral-400">sin contar</span>
                  </p>
                </div>

                <p className="mt-3 text-sm text-neutral-600">
                  <strong className="font-medium">
                    {archivo.nombres} {archivo.nombres === 1 ? "nombre" : "nombres"}
                  </strong>{" "}
                  por reconocer ·{" "}
                  {archivo.piezas.toLocaleString("es-MX", { maximumFractionDigits: 2 })}{" "}
                  {archivo.piezas === 1 ? "pieza" : "piezas"} en {archivo.renglones}{" "}
                  {archivo.renglones === 1 ? "renglon" : "renglones"}
                  {archivo.desde && archivo.hasta && (
                    <>
                      {" · "}
                      {dia(archivo.desde) === dia(archivo.hasta)
                        ? dia(archivo.desde)
                        : `del ${dia(archivo.desde)} al ${dia(archivo.hasta)}`}
                    </>
                  )}
                </p>

                {archivo.ventasCargadas > 0 && (
                  <p className="mt-1 text-xs text-neutral-400">
                    De este archivo ya entraron {archivo.ventasCargadas} ventas; nada mas falta
                    esto.
                  </p>
                )}

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <Link
                    href={`/sales/import/${archivo.batchId}/review`}
                    className="rounded-md bg-neutral-900 px-3.5 py-2 text-sm font-medium text-white shadow-xs transition-colors hover:bg-neutral-800"
                  >
                    Vincular ahora
                  </Link>
                  {archivo.ventasCargadas === 0 && (
                    <DescartarArchivo
                      batchId={archivo.batchId}
                      fileName={archivo.fileName}
                      nombres={archivo.nombres}
                      importe={archivo.importe}
                    />
                  )}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
