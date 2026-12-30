/**
 * Notas de credito: que bajen el inventario, la deuda y el costo, cada una donde le toca.
 *
 *   npx --no-install tsx --env-file=.env scripts/prueba-notas-de-credito.ts
 *
 * Dos mitades. La PURA no toca la base: prueba el calculo del credito, que es donde se decide el
 * dinero. La de BASE escribe de verdad --proveedor, productos, compras, notas-- y lo revienta
 * todo al final con un rollback, asi que no deja nada en produccion.
 *
 * Lo que se afirma, y por que importa:
 *
 *  1. El credito se calcula POR TASA y luego se suma, igual que la deuda de una compra. Si se
 *     sumara primero y se aplicara una tasa promedio, un papel con renglones al 16% y al 0%
 *     daria centavos de diferencia contra la compra que acredita, y esos centavos son justo los
 *     que dejan un folio sin poder darse por pagado.
 *  2. Devolver TODA una compra deja el saldo del proveedor exactamente donde estaba. Es la
 *     prueba que de verdad importa: si no cuadra al centavo, la nota no sirve.
 *  3. Una DEVOLUCION baja la existencia. Una DESCUENTO no la toca. Las dos bajan la deuda.
 *     Confundirlas es el error caro: un descuento restado del inventario deja la bodega corta y
 *     la Auditoria lo lee como merma que nadie se robo.
 *  4. La nota con folio de compra le baja el total a ESE documento en Pagos; la que no lo trae
 *     queda como saldo a favor y solo mueve el saldo general.
 *  5. Borrar la nota lo deshace todo: la mercancia vuelve y el proveedor vuelve a deber.
 */
import Decimal from "decimal.js";
import { prisma } from "../lib/prisma";
import { creditoDeLaNota, costoQueDeshace } from "../lib/notas-de-credito/credito";
import { loQueSeLeDebe } from "../lib/payments/deuda";
import { computeAllSupplierBalances } from "../lib/payments";
import { computeInventarioAlCorte } from "../lib/kardex";

let ok = 0;
const fallas: string[] = [];
function afirmar(condicion: boolean, mensaje: string) {
  if (condicion) ok++;
  else fallas.push(mensaje);
}
function casi(a: Decimal | number, b: number, mensaje: string, tol = 0.005) {
  const v = a instanceof Decimal ? a.toNumber() : a;
  afirmar(Math.abs(v - b) < tol, `${mensaje} (esperaba ${b}, dio ${v})`);
}

// ---------------------------------------------------------------- lo puro
function loPuro() {
  // Un solo renglon al 16%: 100 sin IVA son 116 de deuda.
  casi(
    creditoDeLaNota([{ amount: "100", ivaRate: "16", iepsRate: "0" }]),
    116,
    "cien pesos al 16% acreditan 116",
  );

  // Sin impuesto: lo que baja la deuda es lo mismo que baja el costo.
  casi(
    creditoDeLaNota([{ amount: "100", ivaRate: "0", iepsRate: "0" }]),
    100,
    "sin IVA, el credito es el monto pelon",
  );

  // Dos tasas en el mismo papel. 100 al 16% = 116; 50 al 0% = 50. Total 166.
  // Una tasa promedio (10.67%) daria 165.99 y ahi nace el centavo que nadie encuentra.
  casi(
    creditoDeLaNota([
      { amount: "100", ivaRate: "16", iepsRate: "0" },
      { amount: "50", ivaRate: "0", iepsRate: "0" },
    ]),
    166,
    "dos tasas en el mismo papel se calculan por separado",
  );

  // IEPS antes de IVA, igual que en una compra: 100 + 8% IEPS = 108, + 16% IVA = 125.28.
  casi(
    creditoDeLaNota([{ amount: "100", ivaRate: "16", iepsRate: "8" }]),
    125.28,
    "el IEPS va antes del IVA",
  );

  // Lo que baja el COSTO nunca lleva impuesto.
  casi(
    costoQueDeshace([
      { amount: "100" },
      { amount: "50" },
    ]),
    150,
    "el costo que se deshace es sin impuesto",
  );

  // Y lo mas importante: acreditar una compra entera da EXACTAMENTE lo que esa compra debia.
  const compra = [
    { totalPrice: "873.45", ivaRate: "16", iepsRate: "0" },
    { totalPrice: "212.90", ivaRate: "0", iepsRate: "0" },
    { totalPrice: "64.10", ivaRate: "16", iepsRate: "8" },
  ];
  const nota = compra.map((r) => ({
    amount: r.totalPrice,
    ivaRate: r.ivaRate,
    iepsRate: r.iepsRate,
  }));
  casi(
    creditoDeLaNota(nota),
    loQueSeLeDebe(compra),
    "devolver la compra entera acredita exactamente lo que se debia",
    0.0001,
  );

  console.log(`Lo puro: ${ok} afirmaciones pasaron.`);
}

// ------------------------------------------------------------ contra la base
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

const saldoDe = (rows: { articuloId: string; saldo: number }[], id: string) =>
  rows.find((r) => r.articuloId === id)?.saldo ?? -999;

async function contraLaBase() {
  const suc = await prisma.sucursal.findFirst({
    select: { id: true, name: true, organizationId: true, organization: { select: { name: true } } },
    orderBy: { name: "asc" },
  });
  if (!suc) throw new Error("No hay ninguna sucursal para probar.");
  console.log(`\nProbando en ${suc.organization.name} / ${suc.name}`);

  const notasAntes = await prisma.notaDeCredito.count();

  await sinDejarRastro(async (tx) => {
    const sello = `PRUEBA-NC-${Date.now()}`;
    const org = suc.organizationId;
    const hoy = new Date().toISOString().slice(0, 10);
    const fecha = new Date(`${hoy}T00:00:00.000Z`);

    const proveedor = await tx.supplier.create({
      data: { organizationId: org, name: `${sello} PROVEEDOR` },
      select: { id: true },
    });

    const producto = async (name: string) =>
      (
        await tx.product.create({
          data: {
            organizationId: org,
            name: `${sello} ${name}`,
            baseUnit: "KG",
            currentUnitCost: "100",
            yieldPercentage: "100",
            ivaRate: "16",
          },
          select: { id: true },
        })
      ).id;

    const harina = await producto("HARINA");
    const azucar = await producto("AZUCAR");

    // La compra que se va a acreditar: 10 kg de harina a 100 y 5 de azucar a 100, al 16%.
    const compra = await tx.organization.update({
      where: { id: org },
      data: { nextPurchaseFolio: { increment: 1 } },
      select: { nextPurchaseFolio: true },
    });
    const folioCompra = compra.nextPurchaseFolio - 1;
    await tx.purchase.createMany({
      data: [
        {
          organizationId: org,
          sucursalId: suc.id,
          folio: folioCompra,
          productId: harina,
          supplierId: proveedor.id,
          purchaseDate: fecha,
          presentationLabel: "10 kg",
          presentationQty: "10",
          presentationUnit: "KG",
          totalPrice: "1000",
          computedUnitCost: "100",
          ivaRate: "16",
          iepsRate: "0",
        },
        {
          organizationId: org,
          sucursalId: suc.id,
          folio: folioCompra,
          productId: azucar,
          supplierId: proveedor.id,
          purchaseDate: fecha,
          presentationLabel: "5 kg",
          presentationQty: "5",
          presentationUnit: "KG",
          totalPrice: "500",
          computedUnitCost: "100",
          ivaRate: "16",
          iepsRate: "0",
        },
      ],
    });

    // --- Punto de partida -----------------------------------------------------------------
    const saldosTrasCompra = await computeAllSupplierBalances(suc.id, undefined, tx);
    const deudaTrasCompra = saldosTrasCompra.get(proveedor.id)?.balance ?? 0;
    casi(deudaTrasCompra, 1740, "la compra de 1500 al 16% deja debiendo 1740");

    const alCorteTrasCompra = await computeInventarioAlCorte(
      org,
      suc.id,
      hoy,
      { catalogoCompleto: true },
      tx,
    );
    casi(saldoDe(alCorteTrasCompra.rows, harina), 10, "entraron 10 kg de harina");
    casi(saldoDe(alCorteTrasCompra.rows, azucar), 5, "entraron 5 kg de azucar");

    // --- 1. Una DEVOLUCION: baja inventario Y deuda ------------------------------------------
    const nc1 = await tx.organization.update({
      where: { id: org },
      data: { nextNotaDeCreditoFolio: { increment: 1 } },
      select: { nextNotaDeCreditoFolio: true },
    });
    const folioNota = nc1.nextNotaDeCreditoFolio - 1;
    const devolucion = await tx.notaDeCredito.create({
      data: {
        organizationId: org,
        sucursalId: suc.id,
        folio: folioNota,
        tipo: "DEVOLUCION",
        date: fecha,
        supplierId: proveedor.id,
        purchaseFolio: folioCompra,
        items: {
          create: [
            {
              productId: harina,
              presentationLabel: "4 kg",
              presentationQty: "4",
              presentationUnit: "KG",
              amount: "400",
              computedUnitCost: "100",
              ivaRate: "16",
              iepsRate: "0",
              sortOrder: 0,
            },
          ],
        },
      },
      select: { id: true },
    });

    const trasDevolucion = await computeInventarioAlCorte(
      org,
      suc.id,
      hoy,
      { catalogoCompleto: true },
      tx,
    );
    casi(saldoDe(trasDevolucion.rows, harina), 6, "devolver 4 kg deja 6 en la bodega");
    casi(saldoDe(trasDevolucion.rows, azucar), 5, "el azucar no se movio");

    const saldosTrasDevolucion = await computeAllSupplierBalances(suc.id, undefined, tx);
    const deudaTrasDevolucion = saldosTrasDevolucion.get(proveedor.id)?.balance ?? 0;
    // 400 al 16% son 464 menos de deuda: 1740 - 464 = 1276.
    casi(deudaTrasDevolucion, 1276, "la devolucion de 400 al 16% baja 464 de deuda");

    // --- 2. Un DESCUENTO: baja deuda, NO toca inventario -------------------------------------
    const nc2 = await tx.organization.update({
      where: { id: org },
      data: { nextNotaDeCreditoFolio: { increment: 1 } },
      select: { nextNotaDeCreditoFolio: true },
    });
    await tx.notaDeCredito.create({
      data: {
        organizationId: org,
        sucursalId: suc.id,
        folio: nc2.nextNotaDeCreditoFolio - 1,
        tipo: "DESCUENTO",
        date: fecha,
        supplierId: proveedor.id,
        purchaseFolio: folioCompra,
        comment: "Nos facturo de mas",
        items: {
          create: [
            {
              productId: azucar,
              amount: "100",
              computedUnitCost: "0",
              ivaRate: "16",
              iepsRate: "0",
              sortOrder: 0,
            },
          ],
        },
      },
    });

    const trasDescuento = await computeInventarioAlCorte(
      org,
      suc.id,
      hoy,
      { catalogoCompleto: true },
      tx,
    );
    casi(
      saldoDe(trasDescuento.rows, azucar),
      5,
      "un DESCUENTO no saca mercancia: el azucar sigue en 5",
    );
    casi(saldoDe(trasDescuento.rows, harina), 6, "y no le mueve nada a la harina");

    const saldosTrasDescuento = await computeAllSupplierBalances(suc.id, undefined, tx);
    const deudaTrasDescuento = saldosTrasDescuento.get(proveedor.id)?.balance ?? 0;
    // 100 al 16% son 116 menos: 1276 - 116 = 1160.
    casi(deudaTrasDescuento, 1160, "el descuento si baja la deuda, aunque no mueva mercancia");

    // --- 3. Borrar la devolucion lo deshace --------------------------------------------------
    await tx.notaDeCredito.delete({ where: { id: devolucion.id } });

    const trasBorrar = await computeInventarioAlCorte(
      org,
      suc.id,
      hoy,
      { catalogoCompleto: true },
      tx,
    );
    casi(saldoDe(trasBorrar.rows, harina), 10, "borrar la devolucion regresa los 4 kg");

    const saldosTrasBorrar = await computeAllSupplierBalances(suc.id, undefined, tx);
    const deudaTrasBorrar = saldosTrasBorrar.get(proveedor.id)?.balance ?? 0;
    casi(deudaTrasBorrar, 1624, "y el proveedor vuelve a deberse esos 464 (1740 - 116)");

    // --- 4. Acreditar la compra ENTERA la deja en cero ---------------------------------------
    const nc3 = await tx.organization.update({
      where: { id: org },
      data: { nextNotaDeCreditoFolio: { increment: 1 } },
      select: { nextNotaDeCreditoFolio: true },
    });
    await tx.notaDeCredito.create({
      data: {
        organizationId: org,
        sucursalId: suc.id,
        folio: nc3.nextNotaDeCreditoFolio - 1,
        tipo: "DEVOLUCION",
        date: fecha,
        supplierId: proveedor.id,
        purchaseFolio: folioCompra,
        items: {
          create: [
            {
              productId: harina,
              presentationQty: "10",
              presentationUnit: "KG",
              amount: "1000",
              computedUnitCost: "100",
              ivaRate: "16",
              iepsRate: "0",
              sortOrder: 0,
            },
            {
              productId: azucar,
              presentationQty: "5",
              presentationUnit: "KG",
              // 500 menos los 100 que ya se descontaron con el descuento de arriba.
              amount: "400",
              computedUnitCost: "100",
              ivaRate: "16",
              iepsRate: "0",
              sortOrder: 1,
            },
          ],
        },
      },
    });

    const saldosFinales = await computeAllSupplierBalances(suc.id, undefined, tx);
    const deudaFinal = saldosFinales.get(proveedor.id)?.balance ?? -999;
    casi(
      deudaFinal,
      0,
      "acreditada entera, la compra deja al proveedor en cero: ni un centavo de arrastre",
    );

    const inventarioFinal = await computeInventarioAlCorte(
      org,
      suc.id,
      hoy,
      { catalogoCompleto: true },
      tx,
    );
    casi(saldoDe(inventarioFinal.rows, harina), 0, "devuelta toda, la harina queda en cero");
    casi(saldoDe(inventarioFinal.rows, azucar), 0, "y el azucar tambien");
  });

  const notasDespues = await prisma.notaDeCredito.count();
  afirmar(
    notasAntes === notasDespues,
    `el rollback no dejo rastro (antes ${notasAntes}, despues ${notasDespues})`,
  );
}

async function main() {
  loPuro();
  await contraLaBase();

  console.log(`\n${ok} afirmaciones pasaron.`);
  if (fallas.length > 0) {
    console.log(`\n${fallas.length} FALLARON:`);
    for (const f of fallas) console.log(`  - ${f}`);
    process.exitCode = 1;
  } else {
    console.log("Todo cuadra.");
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
