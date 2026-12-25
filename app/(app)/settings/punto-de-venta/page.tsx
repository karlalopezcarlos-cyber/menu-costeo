import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { ZONA_HORARIA } from "@/lib/format";
import SettingsNav from "../SettingsNav";
import ConexionPanel from "./ConexionPanel";
import AnalyticsPanel from "./AnalyticsPanel";
import { formatMoney } from "@/lib/format";
import { todayDateInputValue } from "@/lib/date-inputs";

/**
 * El nombre con el que se le dicta la direccion a quien configura la caja.
 *
 * Lleva el www a proposito: el middleware manda fondomx.com al canonico con un 308, pero no
 * todos los clientes HTTP siguen un redireccionamiento en POST y el de Soft Restaurant es
 * viejo. Si alguna vez corre en otro lado, NEXT_PUBLIC_APP_URL manda.
 */
const BASE = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/+$/, "") || "https://www.fondomx.com";

function momento(valor: Date): string {
  return valor.toLocaleString("es-MX", {
    timeZone: ZONA_HORARIA,
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
    hour: "numeric",
    minute: "2-digit",
  });
}

export default async function PuntoDeVentaSettingsPage() {
  const user = await requireSucursalContext();
  const esDueno = user.role === "OWNER";

  const [sucursal, conexion, envios, conexionAnalytics, empresaAnalytics, descargas] =
    await Promise.all([
    prisma.sucursal.findUnique({ where: { id: user.sucursalId }, select: { name: true } }),
    esDueno
      ? prisma.posConexion.findUnique({
          where: { sucursalId: user.sucursalId },
          select: { token: true, activa: true, idEmpresa: true, ultimoEnvioEn: true },
        })
      : null,
    prisma.posEnvio.findMany({
      where: { sucursalId: user.sucursalId },
      orderBy: { createdAt: "desc" },
      take: 10,
      select: { id: true, ventas: true, estado: true, detalle: true, createdAt: true },
    }),
    prisma.analyticsConexion.findUnique({
      where: { organizationId: user.organizationId },
      select: { correo: true, activa: true, ultimaEntradaEn: true, ultimoError: true },
    }),
    prisma.analyticsEmpresa.findUnique({
      where: { sucursalId: user.sucursalId },
      select: { idEmpresa: true, nombreAlla: true },
    }),
    prisma.analyticsDescarga.findMany({
      where: { sucursalId: user.sucursalId },
      orderBy: { fecha: "desc" },
      take: 10,
      select: {
        id: true,
        fecha: true,
        firme: true,
        renglones: true,
        total: true,
        estado: true,
        detalle: true,
        bajadaEn: true,
      },
    }),
  ]);

  // Lo que Fondo ya tiene cargado como venta de esos mismos dias. Es la unica comprobacion que
  // de verdad importa antes de dejar de subir el archivo a mano: si el dia que ya cargaste y el
  // que bajo Analytics no dan el mismo total, algo se esta leyendo mal.
  const ventasPorDia = new Map<string, number>();
  if (descargas.length > 0) {
    const ventas = await prisma.dailySale.findMany({
      where: { sucursalId: user.sucursalId, date: { in: descargas.map((d) => d.fecha) } },
      select: { date: true, quantitySold: true, unitPrice: true },
    });
    for (const v of ventas) {
      const clave = v.date.toISOString().slice(0, 10);
      const importe = Number(v.quantitySold) * Number(v.unitPrice);
      ventasPorDia.set(clave, (ventasPorDia.get(clave) ?? 0) + importe);
    }
  }
  if (!sucursal) return null;

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-neutral-900">Configuracion</h1>
        <SettingsNav active="/settings/punto-de-venta" role={user.role} />
        <p className="mt-3 text-sm text-neutral-500">
          De donde salen las ventas de <strong>{sucursal.name}</strong>, para que nadie tenga que
          bajar ni subir un archivo. Hay dos caminos y basta con uno.
        </p>
      </div>

      <div>
        <h2 className="text-sm font-semibold text-neutral-900">
          1. Fondo las baja de Soft Restaurant Admin
        </h2>
        <p className="mb-3 mt-1 text-xs text-neutral-500">
          El camino recomendado: Analytics viene incluido en la licencia y ya tiene las ventas.
          Fondo entra con tu cuenta y las baja.
        </p>
        <AnalyticsPanel
          sucursal={sucursal.name}
          esDueno={esDueno}
          conexion={
            conexionAnalytics
              ? {
                  correo: conexionAnalytics.correo,
                  activa: conexionAnalytics.activa,
                  ultimaEntrada: conexionAnalytics.ultimaEntradaEn
                    ? momento(conexionAnalytics.ultimaEntradaEn)
                    : null,
                  ultimoError: conexionAnalytics.ultimoError,
                }
              : null
          }
          empresa={empresaAnalytics}
          descargas={descargas.map((d) => ({
            id: d.id,
            fecha: d.fecha.toLocaleDateString("es-MX", {
              timeZone: "UTC",
              day: "2-digit",
              month: "short",
              year: "numeric",
            }),
            firme: d.firme,
            renglones: d.renglones,
            total: formatMoney(Number(d.total)),
            estado: d.estado,
            detalle: d.detalle,
            bajadaEn: momento(d.bajadaEn),
            cargada: d.estado === "PROCESADA",
            yaEnFondo: ventasPorDia.has(d.fecha.toISOString().slice(0, 10))
              ? formatMoney(ventasPorDia.get(d.fecha.toISOString().slice(0, 10)) ?? 0)
              : null,
          }))}
          hoy={todayDateInputValue()}
        />
      </div>

      <div>
        <h2 className="text-sm font-semibold text-neutral-900">
          2. La caja se las manda a Fondo
        </h2>
        <p className="mb-3 mt-1 text-xs text-neutral-500">
          Soft Restaurant puede empujarlas sola en cuanto se cobra, pero eso necesita el modulo de
          integracion con ERP, que NationalSoft vende aparte de la licencia.
        </p>
      </div>

      <ConexionPanel
        esDueno={esDueno}
        sucursalName={sucursal.name}
        url={`${BASE}/api/pos/ventas`}
        conexion={
          conexion
            ? {
                token: conexion.token,
                activa: conexion.activa,
                idEmpresa: conexion.idEmpresa,
                ultimoEnvio: conexion.ultimoEnvioEn ? momento(conexion.ultimoEnvioEn) : null,
              }
            : null
        }
      />

      {esDueno && (
        <div className="rounded-xl border border-neutral-200 bg-white p-5 shadow-sm">
          <p className="text-sm font-medium text-neutral-700">Donde se teclea, en Soft Restaurant</p>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-neutral-600">
            <li>Configuracion → Interfaz con ERP y PMS → Configuracion ERP y PMS.</li>
            <li>Palomea <strong>Habilitar integracion con ERP</strong>.</li>
            <li>
              En la tabla de arriba, renglon <strong>Ventas-ERP</strong>: pega la URL, Metodo{" "}
              <strong>POST</strong>, Content-Type <strong>application/json</strong>. El metodo
              viene en GET; cambialo. En GET la peticion viaja sin las ventas adentro.
            </li>
            <li>
              Abajo, con <strong>Agregar</strong>: Catalogo <strong>Ventas-ERP</strong>, KEY{" "}
              <strong>x-api-key</strong>, VALUE la llave, TIPO <strong>Encabezado</strong>.
            </li>
            <li>
              En Envios de Ventas, para probar usa <strong>Al finalizar la venta</strong>: cada
              cobro llega al momento y aqui abajo se ve si funciono. Ya que funcione, cambialo a{" "}
              <strong>Intervalo de tiempo</strong>, porque asi manda en segundo plano cada 5
              minutos; con la otra opcion el cajero espera a que Fondo conteste en cada cobro.
            </li>
          </ol>
        </div>
      )}

      <div className="rounded-xl border border-neutral-200 bg-white p-5 shadow-sm">
        <p className="text-sm font-medium text-neutral-700">Ultimos envios</p>
        {envios.length === 0 ? (
          <p className="mt-2 text-sm text-neutral-400">
            Todavia no llega nada. En cuanto la caja mande el primero aparece aqui.
          </p>
        ) : (
          <ul className="mt-2 space-y-2">
            {envios.map((envio) => (
              <li
                key={envio.id}
                className="border-t border-neutral-100 pt-2 text-sm first:border-0 first:pt-0"
              >
                <p className="text-neutral-700">
                  {envio.ventas === 1 ? "1 venta" : `${envio.ventas} ventas`}
                  <span className="text-neutral-400"> · {momento(envio.createdAt)}</span>
                </p>
                {envio.detalle && <p className="text-xs text-neutral-500">{envio.detalle}</p>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
