import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { getSucursalProductCosts, loadOrgRecipeGraph, getRecipeCost } from "@/lib/costing";
import type { UnitValue } from "@/lib/units";
import { getInternalProductPrices, getInternalRecipePrices } from "@/lib/internal-prices";
import RequisicionForm from "./RequisicionForm";
import { almacenesAlCapturar } from "@/lib/almacenes/captura";
import { almacenesVisibles } from "@/lib/almacenes/permiso";

export default async function NewRequisicionPage() {
  const user = await requireSucursalContext();
  const visibles = almacenesVisibles(user);

  const [products, subRecipes, otrasSucursales, miSucursal, graph] = await Promise.all([
    prisma.product.findMany({
      where: { organizationId: user.organizationId, archivedAt: null },
      orderBy: { name: "asc" },
      select: { id: true, name: true, baseUnit: true },
    }),
    prisma.recipe.findMany({
      where: { organizationId: user.organizationId, archivedAt: null, isMenuItem: false },
      orderBy: { name: "asc" },
      select: { id: true, name: true, yieldUnit: true, yieldQty: true },
    }),
    prisma.sucursal.findMany({
      where: { organizationId: user.organizationId, isActive: true, id: { not: user.sucursalId } },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    prisma.sucursal.findFirstOrThrow({
      where: { id: user.sucursalId },
      select: { id: true, name: true },
    }),
    loadOrgRecipeGraph(user.organizationId, user.sucursalId),
  ]);

  // Los almacenes de cada sucursal destino se traen de una vez: la lista del formulario cambia
  // al cambiar el destino y no hay por que ir al servidor otra vez para pintarla.
  const [{ almacenes: almacenesPropios }, ...almacenesDeCadaDestino] = await Promise.all([
    almacenesAlCapturar(user.organizationId, user.sucursalId, undefined, visibles),
    ...otrasSucursales.map((s) =>
      almacenesAlCapturar(user.organizationId, s.id, undefined, visibles),
    ),
  ]);
  const almacenesPorSucursal: Record<string, typeof almacenesPropios> = Object.fromEntries(
    otrasSucursales.map((s, i) => [s.id, almacenesDeCadaDestino[i].almacenes]),
  );

  /**
   * Mover mercancia de la barra a la cocina es un traspaso de esta sucursal a ella misma.
   *
   * Se ofrece como un destino mas y no como otra pantalla porque es el mismo evento: sale de un
   * cajon de inventario y entra a otro. Solo aparece con dos almacenes o mas, porque con uno no
   * hay de donde a donde.
   */
  const puedeTraspasoInterno = almacenesPropios.length >= 2;
  if (puedeTraspasoInterno) almacenesPorSucursal[miSucursal.id] = almacenesPropios;
  const sucursales = puedeTraspasoInterno ? [miSucursal, ...otrasSucursales] : otrasSucursales;

  const [productCosts, productPrices, recipePrices] = await Promise.all([
    getSucursalProductCosts(
      user.sucursalId,
      products.map((p) => p.id),
    ),
    getInternalProductPrices(
      user.sucursalId,
      products.map((p) => p.id),
    ),
    getInternalRecipePrices(
      user.sucursalId,
      subRecipes.map((r) => r.id),
    ),
  ]);
  const costMemo = new Map();

  return (
    <div className="max-w-4xl space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight text-neutral-900">Nueva requisicion</h1>
      {puedeTraspasoInterno && (
        <p className="-mt-3 text-sm text-neutral-500">
          Para mover mercancia <strong className="font-medium">entre los almacenes de esta misma
          sucursal</strong> --de la barra a la cocina-- escoge esta sucursal como destino y
          marca los dos almacenes. Es el mismo documento: sale de un almacen y entra al otro.
        </p>
      )}
      {sucursales.length === 0 ? (
        <p className="text-sm text-neutral-500">
          No hay otra sucursal activa a la cual enviar productos, ni un segundo almacen aqui al
          cual traspasar. Configura otra sucursal en Configuracion &gt; Sucursales, o un almacen
          mas en Configuracion &gt; Almacenes.
        </p>
      ) : products.length === 0 && subRecipes.length === 0 ? (
        <p className="text-sm text-neutral-500">
          Primero agrega al menos un producto o subreceta en el catalogo.
        </p>
      ) : (
        <RequisicionForm
          almacenesPropios={almacenesPropios}
          almacenesPorSucursal={almacenesPorSucursal}
          miSucursalId={miSucursal.id}
          products={products.map((p) => ({
            id: p.id,
            name: p.name,
            baseUnit: p.baseUnit as UnitValue,
            unitCost: productCosts.get(p.id)?.toNumber() ?? 0,
            unitPrice: productPrices.get(p.id)?.price.toNumber() ?? null,
            ivaRate: productPrices.get(p.id)?.ivaRate ?? 0,
          }))}
          subRecipes={subRecipes.map((r) => {
            // getRecipeCost devuelve lo que cuesta el RENDIMIENTO COMPLETO, no el litro: una
            // subreceta que rinde 4.5 LT y cuesta $309.90 el lote vale $68.87 el litro. Hay que
            // dividir, que es lo que hace la accion al congelar el costo. Sin esta division la
            // pantalla enseñaba el costo del lote como si fuera el unitario.
            let unitCost = 0;
            try {
              unitCost = r.yieldQty.isZero()
                ? 0
                : getRecipeCost(r.id, graph, costMemo).dividedBy(r.yieldQty).toNumber();
            } catch {
              unitCost = 0;
            }
            return {
              id: r.id,
              name: r.name,
              yieldUnit: r.yieldUnit as UnitValue,
              unitCost,
              unitPrice: recipePrices.get(r.id)?.price.toNumber() ?? null,
              ivaRate: recipePrices.get(r.id)?.ivaRate ?? 0,
            };
          })}
          sucursales={sucursales}
        />
      )}
    </div>
  );
}
