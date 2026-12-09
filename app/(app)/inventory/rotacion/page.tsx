import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { todayDateInputValue } from "@/lib/date-inputs";
import { computeRotacionYCobertura } from "@/lib/rotacion";
import InventoryTabs from "../InventoryTabs";
import RotacionTable from "./RotacionTable";
import DiasEditor from "./DiasEditor";

/**
 * Rotacion y cobertura.
 *
 * Nota de ruteo: este archivo convive con `[countId]`. Next resuelve primero el segmento fijo,
 * asi que /inventory/rotacion cae aqui y no en el conteo; los ids de conteo son cuid y nunca
 * van a ser la palabra "rotacion".
 */

/** Por omision se miran los ultimos 30 dias: es el periodo con el que se compra. */
const DIAS_POR_OMISION = 30;

function haceDias(dias: number): string {
  const [a, m, d] = todayDateInputValue().split("-").map(Number);
  return new Date(Date.UTC(a, m - 1, d - dias + 1)).toISOString().slice(0, 10);
}

export default async function RotacionPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireSucursalContext();
  const raw = await searchParams;
  const leer = (key: string) => {
    const value = raw[key];
    return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
  };

  const hoy = todayDateInputValue();
  const hasta = leer("hasta") || hoy;
  const desde = leer("desde") || haceDias(DIAS_POR_OMISION);

  const [rotacion, categorias] = await Promise.all([
    computeRotacionYCobertura(user.organizationId, user.sucursalId, desde, hasta),
    prisma.productCategory.findMany({
      where: { organizationId: user.organizationId },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        diasObjetivo: true,
        diasReposicion: true,
        diasSeguridad: true,
      },
    }),
  ]);

  // Solo las categorias que de verdad tienen algo en esta tabla: ofrecer un filtro que deja la
  // pantalla vacia es ofrecer un callejon.
  const conArticulos = new Set(rotacion.renglones.map((r) => r.categoryId).filter(Boolean));
  const categoriasDelFiltro = categorias.filter((c) => conArticulos.has(c.id));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-neutral-900">Inventario</h1>
        <div className="mt-3">
          <InventoryTabs activa="rotacion" />
        </div>
      </div>

      <p className="max-w-3xl text-sm text-neutral-500">
        Cuanto dura lo que hay, cuanto dinero esta detenido y que esta por acabarse. El consumo
        son las salidas de operacion: ventas, produccion, transformaciones, cortesias y pruebas.
        Las compras no son consumo, y los traspasos entre sucursales tampoco: ahi el producto
        sigue existiendo, nada mas que en otro almacen. Las mermas van por separado, porque la
        respuesta a una merma alta es tirar menos, no comprar mas.
      </p>

      <form className="flex flex-wrap items-end gap-3 rounded-xl border border-neutral-200 bg-white p-4 shadow-sm">
        <label className="flex flex-col gap-1 text-xs font-medium uppercase tracking-wide text-neutral-500">
          Del
          <input
            type="date"
            name="desde"
            defaultValue={desde}
            max={hasta}
            className="rounded-md border border-neutral-200 px-3 py-2 text-sm font-normal normal-case tracking-normal text-neutral-900"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium uppercase tracking-wide text-neutral-500">
          Al
          <input
            type="date"
            name="hasta"
            defaultValue={hasta}
            max={hoy}
            className="rounded-md border border-neutral-200 px-3 py-2 text-sm font-normal normal-case tracking-normal text-neutral-900"
          />
        </label>
        <button
          type="submit"
          className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-neutral-800"
        >
          Ver
        </button>
        <p className="text-xs text-neutral-400">
          {rotacion.dias} dias. Existencia al {hasta}, sobre el {rotacion.basisLabel.toLowerCase()}.
          {rotacion.sinConteo && " Sin conteo fisico, el saldo es arrastre: levanta uno y esto se afina solo."}
        </p>
      </form>

      <RotacionTable
        renglones={rotacion.renglones}
        categorias={categoriasDelFiltro}
        dias={rotacion.dias}
      />

      <details className="rounded-xl border border-neutral-200 bg-white shadow-sm">
        <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-neutral-900">
          Dias objetivo por categoria
        </summary>
        <div className="border-t border-neutral-100 px-4 py-4">
          <p className="mb-4 max-w-3xl text-sm text-neutral-500">
            Cuantos dias de inventario quieres tener de cada cosa. No requieren la misma
            cobertura los perecederos que los abarrotes. <b>Reposicion</b> es lo que tarda en
            llegar un pedido: debajo de esa cobertura un articulo sale como riesgo de faltante.{" "}
            <b>Seguridad</b> es el colchon que se le suma a la compra sugerida, tambien en dias,
            para que crezca y se encoja solo con la demanda. Deja un campo vacio para heredar; el
            gris es lo que esta rigiendo hoy.
          </p>

          <div className="overflow-hidden rounded-lg border border-neutral-200">
            <table className="w-full text-sm">
              <thead className="border-b border-neutral-200 bg-neutral-50 text-left text-neutral-500">
                <tr>
                  <th className="px-4 py-2.5 text-[11px] font-semibold uppercase tracking-[0.08em]">
                    Categoria
                  </th>
                  <th className="px-4 py-2.5 text-right text-[11px] font-semibold uppercase tracking-[0.08em]">
                    Objetivo
                  </th>
                  <th className="px-4 py-2.5 text-right text-[11px] font-semibold uppercase tracking-[0.08em]">
                    Reposicion
                  </th>
                  <th className="px-4 py-2.5 text-right text-[11px] font-semibold uppercase tracking-[0.08em]">
                    Seguridad
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr className="border-b border-neutral-200 bg-neutral-50/60">
                  <td className="px-4 py-2 font-medium text-neutral-900">
                    Todo el negocio
                    <div className="text-xs font-normal text-neutral-400">
                      De aqui hereda lo que no tenga nada propio, subrecetas incluidas
                    </div>
                  </td>
                  {(["diasObjetivo", "diasReposicion", "diasSeguridad"] as const).map((campo) => (
                    <td key={campo} className="px-4 py-2 text-right">
                      <DiasEditor
                        nivel="negocio"
                        campo={campo}
                        valor={rotacion.defaults[campo]}
                        heredado={rotacion.defaults[campo]}
                      />
                    </td>
                  ))}
                </tr>
                {categorias.map((c) => (
                  <tr key={c.id} className="border-t border-neutral-100">
                    <td className="px-4 py-2 text-neutral-900">{c.name}</td>
                    {(["diasObjetivo", "diasReposicion", "diasSeguridad"] as const).map((campo) => (
                      <td key={campo} className="px-4 py-2 text-right">
                        <DiasEditor
                          nivel="categoria"
                          id={c.id}
                          campo={campo}
                          valor={c[campo]}
                          heredado={c[campo] ?? rotacion.defaults[campo]}
                          origen={c[campo] === null ? "negocio" : "categoria"}
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </details>
    </div>
  );
}
