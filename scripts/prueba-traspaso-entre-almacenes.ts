/**
 * El traspaso de la barra a la cocina: que mueva la existencia de un almacen al otro y que no
 * mueva el total de la sucursal.
 *
 * ESCRIBE, pero no deja nada: cada bloque corre dentro de una transaccion que se revienta a
 * proposito al final, y los ayudantes reciben el cliente de ESA transaccion, que es la unica
 * forma de que vean lo que acaban de escribir. Se corre a mano:
 *
 *   npx --no-install tsx --env-file=.env scripts/prueba-traspaso-entre-almacenes.ts
 *
 * Lo que se afirma, y por que:
 *
 *  1. Lo que sale de un almacen entra al otro, cantidad por cantidad. Es lo unico que el
 *     documento promete.
 *  2. EL TOTAL DE LA SUCURSAL NO SE MUEVE. Es la afirmacion que mas vale: el traspaso interno se
 *     guarda como una requisicion de la sucursal a si misma, y el kardex pregunta por origen y
 *     por destino en dos consultas separadas. Si alguna de las dos no viera su mitad, la
 *     sucursal apareceria perdiendo --o ganando-- mercancia cada vez que alguien mueve algo de
 *     estante.
 *  3. Sale en el kardex por los dos lados, y el detalle nombra el ALMACEN, no la sucursal:
 *     "a LA MAR" estando en LA MAR no le dice nada a nadie.
 *  4. No es una venta interna: el renglon va a costo, sin precio y sin IVA, asi que no suma
 *     ingreso ni aparece en Ventas internas --que filtra por precio no nulo--. Cobrarse a uno
 *     mismo le inventaria utilidad a la sucursal contra si misma.
 *  5. Barra a barra, o sin almacenes, se niega: seria un documento que descuenta y abona el
 *     mismo cajon.
 */
import { prisma } from "../lib/prisma";
import { puedeTraspasarseEntreAlmacenes } from "../lib/almacenes/candados";
import { computeInventarioAlCorte, loadKardexRows } from "../lib/kardex";
import { todayDateInputValue } from "../lib/date-inputs";

let ok = 0;
const fallas: string[] = [];
function afirmar(condicion: boolean, mensaje: string) {
  if (condicion) ok++;
  else fallas.push(mensaje);
}

const SE_REVIENTA = "rollback a proposito";
type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

async function sinDejarRastro(fn: (tx: Tx) => Promise<void>) {
  try {
    await prisma.$transaction(
      async (tx) => {
        await fn(tx);
        throw new Error(SE_REVIENTA);
      },
      { timeout: 180_000, maxWait: 20_000 },
    );
  } catch (e) {
    if (!(e instanceof Error) || e.message !== SE_REVIENTA) throw e;
  }
}

const casi = (a: number, b: number) => Math.abs(a - b) < 0.0001;
const saldoDe = (rows: { articuloId: string; saldo: number }[], id: string) =>
  rows.find((r) => r.articuloId === id)?.saldo ?? 0;

async function main() {
  const hoy = todayDateInputValue();

  // --- 5. El candado, que es puro y no necesita base ------------------------------------------
  {
    afirmar(!!puedeTraspasarseEntreAlmacenes("a", "a").error, "dejo traspasar un almacen a si mismo");
    afirmar(!!puedeTraspasarseEntreAlmacenes(null, "b").error, "dejo traspasar sin almacen de origen");
    afirmar(!!puedeTraspasarseEntreAlmacenes("a", null).error, "dejo traspasar sin almacen destino");
    afirmar(!puedeTraspasarseEntreAlmacenes("a", "b").error, "nego un traspaso entre dos almacenes");
  }

  const porSucursal = await prisma.purchase.groupBy({
    by: ["sucursalId"],
    _count: { _all: true },
    orderBy: { _count: { id: "desc" } },
    take: 1,
  });
  if (porSucursal.length === 0) {
    console.log("No hay compras capturadas en ninguna sucursal; nada que probar.");
    return;
  }
  const suc = await prisma.sucursal.findUniqueOrThrow({
    where: { id: porSucursal[0].sucursalId },
    select: { id: true, name: true, organizationId: true },
  });
  const org = suc.organizationId;

  const comprado = await prisma.purchase.findFirstOrThrow({
    where: { sucursalId: suc.id },
    orderBy: { purchaseDate: "desc" },
    select: { productId: true, product: { select: { name: true, baseUnit: true } } },
  });

  console.log(`Probando en ${suc.name} (${porSucursal[0]._count._all} compras)\n`);
  const marca = `ZZTRASPASO-${Date.now()}`;

  await sinDejarRastro(async (tx) => {
    const operacion = await tx.warehouse.create({
      data: { organizationId: org, name: `${marca}-OPERACION` },
      select: { id: true },
    });
    const panaderia = await tx.warehouse.create({
      data: { organizationId: org, name: `${marca}-PANADERIA` },
      select: { id: true },
    });
    await tx.warehouseSucursal.createMany({
      data: [
        { warehouseId: operacion.id, sucursalId: suc.id },
        { warehouseId: panaderia.id, sucursalId: suc.id },
      ],
    });
    await tx.sucursal.update({ where: { id: suc.id }, data: { defaultWarehouseId: operacion.id } });

    const corte = (warehouseId?: string) =>
      computeInventarioAlCorte(org, suc.id, hoy, { warehouseId }, tx);

    const antesOp = (await corte(operacion.id)).rows;
    const antesPan = (await corte(panaderia.id)).rows;
    const antesTodos = (await corte()).rows;

    // Precio e IVA en null y cero: asi es como los guarda la accion para un traspaso interno.
    const org2 = await tx.organization.update({
      where: { id: org },
      data: { nextRequisicionFolio: { increment: 1 } },
      select: { nextRequisicionFolio: true },
    });
    const req = await tx.requisicion.create({
      data: {
        organizationId: org,
        folio: org2.nextRequisicionFolio - 1,
        fromSucursalId: suc.id,
        toSucursalId: suc.id,
        date: new Date(`${hoy}T00:00:00.000Z`),
        note: "prueba de traspaso interno",
        items: {
          create: [
            {
              productId: comprado.productId,
              warehouseId: operacion.id,
              destWarehouseId: panaderia.id,
              quantity: "6",
              unit: comprado.product.baseUnit,
              unitCost: "10",
              unitPrice: null,
              ivaRate: "0",
            },
          ],
        },
      },
      select: { id: true },
    });

    const despuesOp = (await corte(operacion.id)).rows;
    const despuesPan = (await corte(panaderia.id)).rows;
    const despuesTodos = (await corte()).rows;

    // --- 1. Lo que sale de uno entra al otro ---
    afirmar(
      casi(saldoDe(despuesOp, comprado.productId), saldoDe(antesOp, comprado.productId) - 6),
      `al almacen de origen no le salieron las 6 de ${comprado.product.name}: ` +
        `${saldoDe(antesOp, comprado.productId)} -> ${saldoDe(despuesOp, comprado.productId)}`,
    );
    afirmar(
      casi(saldoDe(despuesPan, comprado.productId), saldoDe(antesPan, comprado.productId) + 6),
      `al almacen destino no le entraron las 6 de ${comprado.product.name}: ` +
        `${saldoDe(antesPan, comprado.productId)} -> ${saldoDe(despuesPan, comprado.productId)}`,
    );

    // --- 2. El total de la sucursal no se mueve ---
    afirmar(
      casi(saldoDe(despuesTodos, comprado.productId), saldoDe(antesTodos, comprado.productId)),
      `el total de la sucursal se movio con un traspaso interno: ` +
        `${saldoDe(antesTodos, comprado.productId)} -> ${saldoDe(despuesTodos, comprado.productId)}`,
    );

    // --- 3. Sale en el kardex por los dos lados, nombrando el almacen ---
    const filas = (
      await loadKardexRows(
        org,
        suc.id,
        { articuloId: comprado.productId, dateFrom: hoy, dateTo: hoy },
        tx,
      )
    ).filter((f) => f.href === `/requisitions/${req.id}`);
    const salida = filas.find((f) => f.type === "requisicion_salida");
    const entrada = filas.find((f) => f.type === "requisicion_entrada");
    afirmar(!!salida, "el traspaso interno no salio como salida en el kardex");
    afirmar(!!entrada, "el traspaso interno no salio como entrada en el kardex");
    afirmar(casi(salida?.qtyDelta ?? 0, -6), `la salida del kardex dice ${salida?.qtyDelta}`);
    afirmar(casi(entrada?.qtyDelta ?? 0, 6), `la entrada del kardex dice ${entrada?.qtyDelta}`);
    afirmar(
      (salida?.detail ?? "").includes("almacen"),
      `la salida no nombra el almacen destino: "${salida?.detail}"`,
    );
    afirmar(
      !(salida?.detail ?? "").includes(suc.name),
      `la salida dice el nombre de la sucursal, que es la de uno: "${salida?.detail}"`,
    );
    afirmar(
      (entrada?.detail ?? "").includes("almacen"),
      `la entrada no nombra el almacen de origen: "${entrada?.detail}"`,
    );

    // --- 4. No es una venta interna ---
    const comoVentaInterna = await tx.requisicionItem.count({
      where: { requisicionId: req.id, unitPrice: { not: null } },
    });
    afirmar(comoVentaInterna === 0, "el traspaso interno quedo con precio de venta interna");

    // Y mirando solo SU almacen, cada lado ve nada mas su mitad.
    const soloPanaderia = filas.filter((f) => f.type === "requisicion_entrada");
    afirmar(soloPanaderia.length === 1, "la entrada salio repetida");
  });

  console.log(`${ok} afirmaciones pasaron.`);
  if (fallas.length > 0) {
    console.log(`\n${fallas.length} FALLARON:`);
    for (const f of fallas) console.log(`  - ${f}`);
    process.exitCode = 1;
  } else {
    console.log("Todo bien.");
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
