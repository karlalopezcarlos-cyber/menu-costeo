/**
 * El costo teorico de un periodo no se mueve cuando llega una compra posterior.
 *
 * Por que existe esta prueba. El teorico se calcula al momento: venta por venta, cada platillo
 * se costea con la receta que estaba vigente su dia. La receta si era historica (hay fotos),
 * pero el PRECIO de cada ingrediente salia de la compra mas reciente, sin corte de fecha. Asi,
 * capturar hoy una compra de pollo recosteaba octubre, y con el teorico se movia la Variacion,
 * que es el numero con el que se juzga la cocina. Medido en produccion el 22/12/2026, octubre
 * de MOMA LAFAYETTE llevaba $5,334.83 de corrimiento (3.90%).
 *
 * Lo que se afirma aqui: el teorico de un periodo depende SOLO de datos con fecha dentro del
 * periodo. Se comprueba contra la base de verdad, sin escribir nada: para cada sucursal con al
 * menos dos conteos se recalcula el teorico por un camino independiente -tomando a mano la
 * ultima compra de cada producto con fecha <= al conteo final- y tiene que dar exactamente lo
 * mismo que computeIncomeStatement.
 *
 *   npx --no-install tsx --env-file=.env scripts/prueba-teorico-anclado.ts
 */
import Decimal from "decimal.js";
import { prisma } from "../lib/prisma";
import { loadOrgRecipeGraph, getRecipeCost, getSucursalProductCosts } from "../lib/costing";
import { computeIncomeStatement } from "../lib/income-statement";

type Grafo = Awaited<ReturnType<typeof loadOrgRecipeGraph>>;

const fallas: string[] = [];
function afirmar(que: string, ok: boolean) {
  if (!ok) fallas.push(que);
  console.log(`  ${ok ? "ok  " : "MAL "} ${que}`);
}

/** El mismo grafo, pero valuando cada ingrediente con los costos que se le pasen. */
function conCostos(graph: Grafo, costos: Map<string, Decimal>): Grafo {
  const recipes = new Map(
    [...graph.recipes].map(([id, r]) => [
      id,
      {
        ...r,
        items: r.items.map((i) => ({
          ...i,
          product: i.product
            ? { ...i.product, currentUnitCost: costos.get(i.productId!) ?? new Decimal(0) }
            : null,
        })),
        fotos: r.fotos.map((f) => ({
          ...f,
          items: f.items.map((i) => ({
            ...i,
            product: i.product
              ? { ...i.product, currentUnitCost: costos.get(i.productId!) ?? new Decimal(0) }
              : null,
          })),
        })),
      },
    ]),
  );
  return { ...graph, recipes, productCosts: costos } as Grafo;
}

async function main() {
  console.log("El teorico se ancla al cierre del periodo\n");

  // 1. La pieza de abajo: el corte de fecha en los costos de producto.
  //
  // Se busca un producto comprado dos veces a precios distintos. Cortar en la fecha de la
  // compra vieja tiene que dar el precio VIEJO; sin corte, el nuevo. Esa es toda la regla.
  const compras = await prisma.purchase.findMany({
    orderBy: [{ productId: "asc" }, { purchaseDate: "asc" }],
    select: { sucursalId: true, productId: true, purchaseDate: true, computedUnitCost: true },
  });
  type Compra = (typeof compras)[number];
  let caso: { vieja: Compra; nueva: Compra } | null = null;
  for (let i = 1; i < compras.length && !caso; i++) {
    const vieja = compras[i - 1];
    const mismas = compras.filter(
      (c) => c.productId === vieja.productId && c.sucursalId === vieja.sucursalId,
    );
    const nueva = mismas[mismas.length - 1];
    if (
      nueva.purchaseDate.getTime() > vieja.purchaseDate.getTime() &&
      !new Decimal(nueva.computedUnitCost).equals(new Decimal(vieja.computedUnitCost))
    ) {
      caso = { vieja, nueva };
    }
  }
  if (!caso) throw new Error("No encontre un producto comprado dos veces a precios distintos.");

  const producto = await prisma.product.findUnique({
    where: { id: caso.vieja.productId },
    select: { name: true },
  });
  const viejo = new Decimal(caso.vieja.computedUnitCost);
  const nuevo = new Decimal(caso.nueva.computedUnitCost);
  console.log(`getSucursalProductCosts (${producto?.name ?? caso.vieja.productId})`);

  const sinCorte = await getSucursalProductCosts(caso.vieja.sucursalId, [caso.vieja.productId]);
  const conCorte = await getSucursalProductCosts(
    caso.vieja.sucursalId,
    [caso.vieja.productId],
    caso.vieja.purchaseDate,
  );
  afirmar(
    `sin corte vale la compra mas reciente ($${nuevo.toFixed(4)})`,
    !!sinCorte.get(caso.vieja.productId)?.equals(nuevo),
  );
  afirmar(
    `cortado al ${caso.vieja.purchaseDate.toISOString().slice(0, 10)} vale la de ese dia ($${viejo.toFixed(4)})`,
    !!conCorte.get(caso.vieja.productId)?.equals(viejo),
  );
  afirmar(
    "o sea: una compra posterior al corte no cuenta",
    !conCorte.get(caso.vieja.productId)?.equals(nuevo),
  );

  // 2. La pieza de arriba: el teorico del Estado de Resultados, por sucursal.
  const sucursales = await prisma.sucursal.findMany({
    select: { id: true, name: true, organizationId: true },
  });

  let periodosRevisados = 0;
  for (const s of sucursales) {
    const conteos = await prisma.inventoryCount.findMany({
      where: { sucursalId: s.id },
      orderBy: { date: "desc" },
      take: 3,
      select: { id: true, date: true },
    });
    if (conteos.length < 2) continue;

    const graph = await loadOrgRecipeGraph(s.organizationId, s.id, { conHistorial: true });
    const todosLosIds = [...graph.productCosts.keys()];
    if (todosLosIds.length === 0) continue;

    for (let k = 0; k + 1 < conteos.length; k++) {
      const final = conteos[k];
      const inicial = conteos[k + 1];
      const desde = new Date(inicial.date.getTime() + 86400000);

      const sales = await prisma.dailySale.findMany({
        where: { sucursalId: s.id, date: { gte: desde, lte: final.date } },
        select: { recipeId: true, quantitySold: true, date: true },
      });
      if (sales.length === 0) continue;

      // El camino independiente: aqui se vuelve a escribir la regla de los tres escalones, con
      // el corte de fecha en el primero. No se llama a getSucursalProductCosts a proposito:
      // comparar una funcion contra si misma no prueba nada.
      const alCorte = new Map<string, Decimal>();
      const comprasHasta = await prisma.purchase.findMany({
        where: { sucursalId: s.id, productId: { in: todosLosIds }, purchaseDate: { lte: final.date } },
        orderBy: [{ purchaseDate: "desc" }, { createdAt: "desc" }],
        select: { productId: true, computedUnitCost: true },
      });
      for (const p of comprasHasta) {
        if (!alCorte.has(p.productId)) alCorte.set(p.productId, new Decimal(p.computedUnitCost));
      }
      const sinCompra = todosLosIds.filter((id) => !alCorte.has(id));
      if (sinCompra.length > 0) {
        const capturados = await prisma.sucursalProductCost.findMany({
          where: { sucursalId: s.id, productId: { in: sinCompra }, unitCost: { gt: 0 } },
          select: { productId: true, unitCost: true },
        });
        for (const c of capturados) alCorte.set(c.productId, new Decimal(c.unitCost));
      }
      const sinPropia = todosLosIds.filter((id) => !alCorte.has(id));
      if (sinPropia.length > 0) {
        const deLaOrg = await prisma.purchase.findMany({
          where: { productId: { in: sinPropia }, purchaseDate: { lte: final.date } },
          orderBy: [{ purchaseDate: "desc" }, { createdAt: "desc" }],
          select: { productId: true, computedUnitCost: true },
        });
        for (const p of deLaOrg) {
          if (!alCorte.has(p.productId) && new Decimal(p.computedUnitCost).gt(0)) {
            alCorte.set(p.productId, new Decimal(p.computedUnitCost));
          }
        }
      }
      const sinNada = todosLosIds.filter((id) => !alCorte.has(id));
      if (sinNada.length > 0) {
        const delCatalogo = await prisma.product.findMany({
          where: { id: { in: sinNada }, currentUnitCost: { gt: 0 } },
          select: { id: true, currentUnitCost: true },
        });
        for (const pr of delCatalogo) alCorte.set(pr.id, new Decimal(pr.currentUnitCost));
      }

      const memo = new Map<string, Decimal>();
      const grafoAlCorte = conCostos(graph, alCorte);
      let aMano = new Decimal(0);
      for (const venta of sales) {
        let c = new Decimal(0);
        try {
          c = getRecipeCost(venta.recipeId, grafoAlCorte, memo, venta.date);
        } catch {
          c = new Decimal(0);
        }
        aMano = aMano.plus(c.times(new Decimal(venta.quantitySold)));
      }

      const reporte = await computeIncomeStatement(s.organizationId, s.id, inicial.id, final.id);
      const delReporte = new Decimal(reporte.costoPotencial.consolidado);

      const etiqueta =
        `${s.name} ${desde.toISOString().slice(5, 10)} a ${final.date.toISOString().slice(5, 10)}: ` +
        `teorico $${delReporte.toFixed(2)}`;
      // Un centavo de tolerancia: el reporte suma por grupo y aqui se suma de corrido.
      afirmar(etiqueta, delReporte.minus(aMano).abs().lte(new Decimal("0.01")));
      periodosRevisados++;
    }
  }

  afirmar(`se revisaron periodos de verdad (${periodosRevisados})`, periodosRevisados > 0);

  console.log(
    fallas.length === 0
      ? "\ntodo bien"
      : `\nFALLARON ${fallas.length}:\n  - ${fallas.join("\n  - ")}`,
  );
  process.exitCode = fallas.length === 0 ? 0 : 1;
}

main().finally(() => prisma.$disconnect());
