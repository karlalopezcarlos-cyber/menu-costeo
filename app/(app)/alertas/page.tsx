import { Suspense } from "react";
import Link from "next/link";
import { requireSucursalContext } from "@/lib/tenant";
import { calcularAlertas, CORTES } from "@/lib/alertas/calcular";
import { ETIQUETAS, pesos, type GrupoDeAlertas } from "@/lib/alertas/tipos";
import { clavesVisibles } from "@/lib/alertas/vistas";
import MarcarVistas from "./MarcarVistas";

/**
 * Centro de alertas: que hay que hacer hoy en esta sucursal, ordenado por dinero.
 *
 * La lista va dentro de un Suspense porque el calculo tarda segundos --cobertura de cada
 * articulo, conteo a conteo-- y una pantalla que no pinta nada hasta terminar se siente rota.
 * Primero aparece el encabezado, y las tarjetas llegan cuando estan.
 */

export const dynamic = "force-dynamic";

const TONOS: Record<GrupoDeAlertas["tipo"], { etiqueta: string; borde: string }> = {
  comprar: { etiqueta: "bg-red-100 text-red-800", borde: "border-red-200" },
  no_comprar: { etiqueta: "bg-amber-100 text-amber-900", borde: "border-amber-200" },
  contar: { etiqueta: "bg-neutral-200 text-neutral-800", borde: "border-neutral-200" },
  precio: { etiqueta: "bg-orange-100 text-orange-900", borde: "border-orange-200" },
  margen: { etiqueta: "bg-violet-100 text-violet-900", borde: "border-violet-200" },
};

const COMO_SE_LEE: Record<GrupoDeAlertas["tipo"], string> = {
  comprar:
    "Lo que se acaba antes de que alcance a llegar la reposicion. El sugerido ya descuenta lo que viene en camino.",
  no_comprar:
    "Lo que sobra: hay mas dias guardados que los del objetivo. Es dinero que ya se gasto y esta en el almacen.",
  contar:
    "Lo que hay que ir a pesar: existencia que vale dinero y hace rato que nadie verifica, y la que esta en rojo. Una existencia negativa no es un faltante, es que salio mas de lo que entro, y eso se arregla contando, no comprando.",
  precio:
    "La ultima compra salio mas cara que la anterior. No es una estimacion: son dos facturas capturadas, una al lado de la otra. Lo unico calculado es cuanto pesa al mes, con el consumo que ya mide Rotacion.",
  margen:
    "Platillos que hoy dejan menos que el mes pasado, comparando ventas reales de los dos meses y costeando cada uno con los precios de SU momento. Solo entran los que tienen el costeo completo en las dos fechas.",
};

const SIN_NADA: Record<GrupoDeAlertas["tipo"], string> = {
  comprar: "Nada esta por acabarse. Todo tiene cobertura para lo que tarda en llegar.",
  no_comprar: "No hay sobrestock que valga la pena mover.",
  contar: "Todo lo que vale la pena se conto hace poco, y nada esta en rojo.",
  precio: "Ningun proveedor subio de precio este mes, o lo que subio no pesa.",
  margen: "Ningun platillo perdio margen contra el mes pasado.",
};

function Insignia({ tipo }: { tipo: GrupoDeAlertas["tipo"] }) {
  const { titulo, coletilla } = ETIQUETAS[tipo];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] font-semibold uppercase tracking-[0.08em] ${TONOS[tipo].etiqueta}`}
    >
      {titulo}
      <span className="font-medium normal-case tracking-normal opacity-80">· {coletilla}</span>
    </span>
  );
}

function Grupo({ grupo }: { grupo: GrupoDeAlertas }) {
  const { titulo } = ETIQUETAS[grupo.tipo];
  return (
    <section className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold text-neutral-900">
          {titulo}
          {grupo.total > 0 && (
            <span className="ml-2 font-normal text-neutral-500">
              {grupo.alertas.length < grupo.total
                ? `los ${grupo.alertas.length} de mas peso, de ${grupo.total}`
                : `${grupo.total}`}{" "}
              · {pesos(grupo.dinero)} en total
            </span>
          )}
        </h2>
        {grupo.total > grupo.alertas.length && (
          <Link
            href={grupo.verTodasHref}
            className="text-sm font-medium text-brand-600 hover:underline"
          >
            Ver todas →
          </Link>
        )}
      </div>
      <p className="text-xs text-neutral-500">{COMO_SE_LEE[grupo.tipo]}</p>

      {grupo.alertas.length === 0 ? (
        <p className="rounded-xl border border-neutral-200 bg-white p-4 text-sm text-neutral-500 shadow-sm">
          {SIN_NADA[grupo.tipo]}
        </p>
      ) : (
        <ul className="space-y-2">
          {grupo.alertas.map((alerta) => (
            <li
              key={alerta.clave}
              className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-white p-4 shadow-sm ${TONOS[alerta.tipo].borde}`}
            >
              <div className="min-w-0">
                <Insignia tipo={alerta.tipo} />
                <p className="mt-1.5 text-base font-medium text-neutral-900">
                  {alerta.articuloNombre}
                  <span className="font-normal text-neutral-600">, {alerta.detalle}</span>
                </p>
                <p className="mt-0.5 text-xs text-neutral-500">
                  {alerta.nota}
                  {/* La confianza se dice en comprar y en sobrestock, donde el numero es la
                      base de una decision. En las de contar sobra: que esa existencia no esta
                      verificada es justo lo que dice la tarjeta. */}
                  {alerta.tipo !== "contar" && alerta.confianza !== "alta" && (
                    <span className="text-neutral-400">
                      {" "}
                      · confianza {alerta.confianza}: esa existencia no se ha verificado
                    </span>
                  )}
                </p>
              </div>
              <Link
                href={alerta.href}
                className="shrink-0 rounded-md border border-neutral-200 bg-white px-3.5 py-2 text-sm font-medium text-neutral-700 shadow-xs transition-colors hover:border-neutral-300 hover:bg-neutral-50"
              >
                {alerta.accion}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

async function Lista({
  organizationId,
  sucursalId,
}: {
  organizationId: string;
  sucursalId: string;
}) {
  const centro = await calcularAlertas(organizationId, sucursalId);
  const [comprar, noComprar, contar, precio, margen] = centro.grupos;

  return (
    <div className="space-y-6">
      {/* Con esto se apaga la campanita: lo que se esta viendo deja de contar como nuevo. */}
      <MarcarVistas sucursalId={sucursalId} claves={clavesVisibles(centro)} />
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl border border-neutral-200 bg-white p-4 shadow-sm">
        <p className="text-sm font-medium text-neutral-900">
          Hoy tienes {centro.acciones} {centro.acciones === 1 ? "accion" : "acciones"}
        </p>
        {/* Tres numeros y no uno: comprar, tener detenido y no haber contado son tres cosas
            distintas, y sumarlas daria un total que no significa nada. */}
        <p className="text-sm text-neutral-500">
          Por comprar <b className="text-neutral-800">{pesos(comprar.dinero)}</b>
        </p>
        <p className="text-sm text-neutral-500">
          Detenido <b className="text-neutral-800">{pesos(noComprar.dinero)}</b>
        </p>
        <p className="text-sm text-neutral-500">
          Sin verificar <b className="text-neutral-800">{pesos(contar.dinero)}</b>
        </p>
        {precio.total > 0 && (
          <p className="text-sm text-neutral-500">
            Se encarecio <b className="text-neutral-800">{pesos(precio.dinero)}</b> al mes
          </p>
        )}
        {margen.total > 0 && (
          <p className="text-sm text-neutral-500">
            Margen perdido <b className="text-neutral-800">{pesos(margen.dinero)}</b>
          </p>
        )}
      </div>

      {/* Lo primero que hay que saber antes de creerle a cualquier tarjeta. */}
      {centro.diasDesdeElConteo !== null && centro.diasDesdeElConteo > CORTES.diasSinContar && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          Las existencias cuelgan del {centro.baseDelConteo.toLowerCase()}, de hace{" "}
          {centro.diasDesdeElConteo} dias. Mientras no haya un conteo nuevo, lo de comprar,
          sobrestock y contar es una estimacion: entre mas viejo el conteo, mas se despega de lo
          que de verdad hay. Las de precio y margen no dependen del conteo: esas salen de
          facturas y ventas capturadas.
        </p>
      )}
      {centro.diasDesdeElConteo === null && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          Esta sucursal no tiene ni un conteo de inventario, asi que no hay existencia de donde
          partir. Captura el primero en Inventario y las alertas de comprar, sobrestock y contar
          empiezan a servir. Las de precio y margen funcionan sin conteo.
        </p>
      )}

      {centro.grupos.map((grupo) => (
        <Grupo key={grupo.tipo} grupo={grupo} />
      ))}

      <p className="text-xs text-neutral-400">
        El consumo se mide del {centro.desde} al {centro.hasta}. Los dias objetivo, de reposicion
        y de seguridad de cada producto se configuran en Inventario &gt; Rotacion y cobertura.
      </p>
    </div>
  );
}

function Esqueleto() {
  return (
    <div className="space-y-3">
      <p className="text-sm text-neutral-500">Midiendo la cobertura de cada articulo...</p>
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="h-20 animate-pulse rounded-xl border border-neutral-200 bg-white" />
      ))}
    </div>
  );
}

export default async function AlertasPage() {
  const user = await requireSucursalContext();

  return (
    <div className="max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-neutral-900">
          Centro de alertas
        </h1>
        <p className="mt-1 max-w-2xl text-sm text-neutral-500">
          Lo que hay que atender en esta sucursal, ordenado por lo que cuesta. No hay un
          calculo aparte: sale de Rotacion y cobertura, de las compras capturadas y de las
          ventas de los ultimos dos meses. Aqui solo esta el recorte de lo que mas pesa.
        </p>
      </div>

      <Suspense fallback={<Esqueleto />}>
        <Lista organizationId={user.organizationId} sucursalId={user.sucursalId} />
      </Suspense>
    </div>
  );
}
