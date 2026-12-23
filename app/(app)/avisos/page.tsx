import Link from "next/link";
import { requireSucursalContext } from "@/lib/tenant";
import { cargarTablero } from "@/lib/avisos/tablero";
import { puedePublicar as puedeEscribir } from "@/lib/avisos/publicar";
import { PublicarAviso } from "./FormularioDeAviso";
import MarcarVistos from "./MarcarVistos";
import TarjetaDeAviso from "./TarjetaDeAviso";

/**
 * El tablero de avisos de la sucursal.
 *
 * No lleva permiso de panel: leerlo lo puede hacer cualquiera que entre a esta sucursal, y un
 * tablero que no todos pueden abrir no sirve de tablero. Lo que si lleva permiso es escribir
 * en el (PUBLISH_ANNOUNCEMENTS, en Configuracion > Usuarios).
 *
 * Lo que se publica aqui NO sale de esta sucursal. Quien ve varias y quiere avisar en otra,
 * cambia de sucursal arriba y publica alla.
 */

export const dynamic = "force-dynamic";

export default async function AvisosPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireSucursalContext();
  const params = await searchParams;
  const verRetirados = params.retirados === "1";
  const puedePublicar = puedeEscribir({ role: user.role, permissions: user.permissions ?? [] });

  const tablero = await cargarTablero(
    user.organizationId,
    user.sucursalId,
    user.id,
    { conNombres: puedePublicar, archivados: verRetirados },
  );

  const sinVer = tablero.avisos.filter((a) => !a.loVi && !a.archivado).map((a) => a.id);

  return (
    <div className="max-w-3xl space-y-6">
      {/* El visto se manda despues de pintar, no al armar la pagina. Ver MarcarVistos. */}
      <MarcarVistos ids={sinVer} />

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-neutral-900">
            {verRetirados ? "Avisos retirados" : "Avisos"}
          </h1>
          <p className="mt-1 max-w-xl text-sm text-neutral-500">
            El tablero de esta sucursal. Lo que se publica aqui lo ve su gente y nadie mas: los
            avisos no se cruzan entre sucursales.
          </p>
        </div>
        {puedePublicar && !verRetirados && <PublicarAviso />}
      </div>

      {tablero.avisos.length === 0 ? (
        <p className="rounded-xl border border-neutral-200 bg-white p-6 text-sm text-neutral-500 shadow-sm">
          {verRetirados
            ? "No hay avisos retirados."
            : puedePublicar
              ? "El tablero esta vacio. Escribe el primer aviso y le aparecera a toda la sucursal con su campanita."
              : "No hay avisos publicados en esta sucursal."}
        </p>
      ) : (
        <div className="space-y-4">
          {tablero.avisos.map((aviso) => (
            <TarjetaDeAviso key={aviso.id} aviso={aviso} puedePublicar={puedePublicar} />
          ))}
        </div>
      )}

      {puedePublicar && (tablero.archivados > 0 || verRetirados) && (
        <p className="text-sm">
          <Link
            href={verRetirados ? "/avisos" : "/avisos?retirados=1"}
            className="font-medium text-brand-600 hover:underline"
          >
            {verRetirados
              ? "← Volver al tablero"
              : `Ver ${tablero.archivados} ${tablero.archivados === 1 ? "aviso retirado" : "avisos retirados"} →`}
          </Link>
        </p>
      )}
    </div>
  );
}
