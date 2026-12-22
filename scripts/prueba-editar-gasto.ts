/**
 * Corregir un gasto: que el gasto cambie, que su salida de dinero lo siga, y que no se pueda
 * tocar lo que no se debe.
 *
 * ESCRIBE Y SE DESHACE. Cada escenario vive dentro de una transaccion que al final se revienta
 * a proposito, asi que corre contra produccion sin dejar nada. Al terminar se vuelve a
 * preguntar por los ids que se crearon --por id, no por nombre-- para comprobar que de verdad
 * no quedo ninguno.
 *
 * Cada escenario abre su propia transaccion: en Postgres un comando que falla aborta la
 * transaccion entera, asi que compartir una haria que la primera caida tumbara a las demas.
 *
 * OJO: necesita la migracion 20261222010000_movimiento_editado aplicada. Sin ella la base no
 * conoce el tipo de bitacora MOVIMIENTO_EDITADO, el INSERT falla y --como en Postgres un
 * comando que falla aborta la transaccion entera-- se cae todo lo que venga despues.
 *
 *   npx --no-install tsx --env-file=.env scripts/prueba-editar-gasto.ts
 */
import Decimal from "decimal.js";
import { prisma } from "../lib/prisma";
import { corregirConceptoDeGasto, corregirDatosDelPapel } from "../lib/gastos/editar";
import { cargarPapelDeGasto } from "../lib/gastos/papel";
import { totalDeGasto } from "../lib/gastos/desglose";

const REVENTAR = "ROLLBACK A PROPOSITO";

let fallas = 0;
function ok(condicion: boolean, mensaje: string) {
  if (condicion) {
    console.log(`  ok   ${mensaje}`);
    return;
  }
  fallas += 1;
  console.log(`  FALLA ${mensaje}`);
}

/** Todo lo que se creo, para comprobar al final que no sobrevivio nada. */
const creados = { gastos: [] as string[], egresos: [] as string[], cierres: [] as string[] };

async function enTransaccion(nombre: string, cuerpo: (tx: never) => Promise<void>) {
  console.log(`\n${nombre}`);
  try {
    await prisma.$transaction(async (tx) => {
      await cuerpo(tx as never);
      throw new Error(REVENTAR);
    });
  } catch (error) {
    if (!(error instanceof Error) || error.message !== REVENTAR) throw error;
  }
}

async function main() {
  // Un escenario de verdad: la sucursal con mas gastos capturados.
  const sucursal = await prisma.sucursal.findFirst({
    where: { expenses: { some: {} } },
    orderBy: { expenses: { _count: "desc" } },
    select: { id: true, name: true, organizationId: true },
  });
  if (!sucursal) throw new Error("No hay una sucursal con gastos.");

  const [conceptos, proveedores, cuenta, usuario] = await Promise.all([
    prisma.product.findMany({
      where: {
        organizationId: sucursal.organizationId,
        archivedAt: null,
        category: { isExpense: true },
      },
      take: 2,
      orderBy: { name: "asc" },
      select: { id: true, name: true, expenseCategoryId: true },
    }),
    prisma.supplier.findMany({
      where: { organizationId: sucursal.organizationId },
      take: 2,
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    prisma.account.findFirst({
      where: { organizationId: sucursal.organizationId },
      select: { id: true, name: true },
    }),
    prisma.user.findFirst({
      where: { organizationId: sucursal.organizationId },
      select: { id: true },
    }),
  ]);
  if (conceptos.length < 2 || proveedores.length < 2 || !cuenta || !usuario) {
    throw new Error("Falta catalogo en esa organizacion para montar la prueba.");
  }

  const ctx = {
    organizationId: sucursal.organizationId,
    sucursalId: sucursal.id,
    userId: usuario.id,
  };
  console.log(`Sucursal: ${sucursal.name}`);

  const FECHA = new Date("2026-03-11T00:00:00.000Z");
  const OTRA_FECHA = new Date("2026-03-18T00:00:00.000Z");

  /** Un papel de dos conceptos, el primero pagado desde una cuenta. */
  async function montarPapel(
    tx: typeof prisma,
    opciones: { conciliado?: boolean; folio?: string | null } = {},
  ) {
    const folio = opciones.folio === undefined ? "PRUEBA-A-1" : opciones.folio;
    const uno = await tx.expense.create({
      data: {
        organizationId: ctx.organizationId,
        sucursalId: ctx.sucursalId,
        date: FECHA,
        supplierId: proveedores[0].id,
        productId: conceptos[0].id,
        categoryId: conceptos[0].expenseCategoryId,
        concept: conceptos[0].name,
        amount: "100",
        ivaRate: "16",
        invoiceFolio: folio,
        createdByUserId: ctx.userId,
      },
      select: { id: true },
    });
    const dos = await tx.expense.create({
      data: {
        organizationId: ctx.organizationId,
        sucursalId: ctx.sucursalId,
        date: FECHA,
        supplierId: proveedores[0].id,
        productId: conceptos[1].id,
        categoryId: conceptos[1].expenseCategoryId,
        concept: conceptos[1].name,
        amount: "50",
        ivaRate: "0",
        invoiceFolio: folio,
        createdByUserId: ctx.userId,
      },
      select: { id: true },
    });
    const egreso = await tx.accountMovement.create({
      data: {
        organizationId: ctx.organizationId,
        sucursalId: ctx.sucursalId,
        accountId: cuenta!.id,
        date: FECHA,
        direction: "EGRESO",
        amount: totalDeGasto("100", "16").toFixed(2),
        origin: "GASTO",
        concept: conceptos[0].name,
        expenseId: uno.id,
        createdByUserId: ctx.userId,
        ...(opciones.conciliado ? { reconciledAt: new Date() } : {}),
      },
      select: { id: true },
    });
    creados.gastos.push(uno.id, dos.id);
    creados.egresos.push(egreso.id);
    return { uno: uno.id, dos: dos.id, egreso: egreso.id };
  }

  await enTransaccion("El papel se arma con sus dos conceptos", async (tx: never) => {
    const t = tx as unknown as typeof prisma;
    const { uno, dos } = await montarPapel(t);
    const papel = await cargarPapelDeGasto(ctx.sucursalId, uno, t);
    ok(papel !== null, "se abre entrando por el primer concepto");
    ok(papel?.conceptos.length === 2, `trae los 2 conceptos (trajo ${papel?.conceptos.length})`);
    ok(
      Math.abs((papel?.desglose.total ?? 0) - (116 + 50)) < 0.005,
      `a pagar ${papel?.desglose.total} (esperado 166)`,
    );
    const porElOtro = await cargarPapelDeGasto(ctx.sucursalId, dos, t);
    ok(
      porElOtro?.conceptos.length === 2,
      "entrando por el segundo concepto se arma el mismo papel",
    );
    ok(papel?.bloqueo === null, "un gasto sin abonos y sin conciliar si se puede editar");
  });

  await enTransaccion("Cambiar fecha, proveedor y folio mueve a todo el papel", async (tx: never) => {
    const t = tx as unknown as typeof prisma;
    const { uno, dos, egreso } = await montarPapel(t);

    const r = await corregirDatosDelPapel(t as never, ctx, {
      expenseId: uno,
      date: OTRA_FECHA,
      supplierId: proveedores[1].id,
      invoiceFolio: "PRUEBA-A-2",
    });
    ok(!r.error, `se guardo sin error (${r.error ?? "sin error"})`);

    const despues = await t.expense.findMany({
      where: { id: { in: [uno, dos] } },
      select: { id: true, date: true, supplierId: true, invoiceFolio: true },
    });
    ok(
      despues.every((g) => g.date.getTime() === OTRA_FECHA.getTime()),
      "los DOS conceptos quedaron en la fecha nueva",
    );
    ok(
      despues.every((g) => g.supplierId === proveedores[1].id),
      "los dos quedaron con el proveedor nuevo",
    );
    ok(
      despues.every((g) => g.invoiceFolio === "PRUEBA-A-2"),
      "los dos quedaron con el folio nuevo",
    );

    const mov = await t.accountMovement.findUnique({
      where: { id: egreso },
      select: { date: true },
    });
    ok(
      mov?.date.getTime() === OTRA_FECHA.getTime(),
      "la salida de dinero se movio al mismo dia que el gasto",
    );
  });

  await enTransaccion("Guardar sin cambiar nada no escribe", async (tx: never) => {
    const t = tx as unknown as typeof prisma;
    const { uno } = await montarPapel(t);
    const r = await corregirDatosDelPapel(t as never, ctx, {
      expenseId: uno,
      date: FECHA,
      supplierId: proveedores[0].id,
      invoiceFolio: "PRUEBA-A-1",
    });
    ok(r.sinCambios === true, "se reporta como 'sin cambios'");
  });

  await enTransaccion("Corregir el importe arrastra la salida de dinero", async (tx: never) => {
    const t = tx as unknown as typeof prisma;
    const { uno, egreso } = await montarPapel(t);

    const r = await corregirConceptoDeGasto(t as never, ctx, {
      expenseId: uno,
      productId: conceptos[1].id,
      categoryId: null,
      amount: new Decimal("431.034483"),
      ivaRate: new Decimal("16"),
      comment: "corregido en la prueba",
    });
    ok(!r.error, `se guardo sin error (${r.error ?? "sin error"})`);

    const gasto = await t.expense.findUnique({
      where: { id: uno },
      select: { amount: true, concept: true, productId: true, comment: true },
    });
    ok(Number(gasto?.amount) === 431.034483, `el monto quedo en ${gasto?.amount}`);
    ok(gasto?.concept === conceptos[1].name, `el concepto quedo en "${gasto?.concept}"`);
    ok(gasto?.productId === conceptos[1].id, "el concepto apunta al producto nuevo");
    ok(gasto?.comment === "corregido en la prueba", "se guardo el comentario");

    const mov = await t.accountMovement.findUnique({
      where: { id: egreso },
      select: { amount: true, concept: true },
    });
    // 431.034483 + 16% = 499.9999... y lo que sale de la cuenta son 500.00 clavados.
    ok(Number(mov?.amount) === 500, `la salida quedo en ${mov?.amount} (esperado 500.00)`);
    ok(mov?.concept === conceptos[1].name, "la salida se llama como el concepto nuevo");

    const huella = await t.accountActivity.findFirst({
      where: { accountId: cuenta!.id, type: "MOVIMIENTO_EDITADO" },
      orderBy: { createdAt: "desc" },
      select: { message: true },
    });
    ok(
      Boolean(huella?.message.includes("500")),
      `quedo la huella en la bitacora de la cuenta: ${huella?.message ?? "NO QUEDO"}`,
    );
  });

  await enTransaccion("Un monto en cero o negativo no pasa", async (tx: never) => {
    const t = tx as unknown as typeof prisma;
    const { uno } = await montarPapel(t);
    const r = await corregirConceptoDeGasto(t as never, ctx, {
      expenseId: uno,
      productId: conceptos[0].id,
      categoryId: null,
      amount: new Decimal("0"),
      ivaRate: new Decimal("16"),
      comment: null,
    });
    ok(Boolean(r.error), `se rechazo: ${r.error}`);
    const gasto = await t.expense.findUnique({ where: { id: uno }, select: { amount: true } });
    ok(Number(gasto?.amount) === 100, "el monto quedo como estaba");
  });

  await enTransaccion("Un IVA fuera de 0 a 100 no pasa", async (tx: never) => {
    const t = tx as unknown as typeof prisma;
    const { uno } = await montarPapel(t);
    const r = await corregirConceptoDeGasto(t as never, ctx, {
      expenseId: uno,
      productId: conceptos[0].id,
      categoryId: null,
      amount: new Decimal("100"),
      ivaRate: new Decimal("180"),
      comment: null,
    });
    ok(Boolean(r.error), `se rechazo: ${r.error}`);
  });

  await enTransaccion("Con la salida conciliada no se puede editar", async (tx: never) => {
    const t = tx as unknown as typeof prisma;
    const { uno } = await montarPapel(t, { conciliado: true });

    const r = await corregirConceptoDeGasto(t as never, ctx, {
      expenseId: uno,
      productId: conceptos[0].id,
      categoryId: null,
      amount: new Decimal("999"),
      ivaRate: new Decimal("16"),
      comment: null,
    });
    ok(Boolean(r.error?.includes("conciliada")), `se rechazo: ${r.error}`);

    const datos = await corregirDatosDelPapel(t as never, ctx, {
      expenseId: uno,
      date: OTRA_FECHA,
      supplierId: proveedores[1].id,
      invoiceFolio: "X",
    });
    ok(Boolean(datos.error?.includes("conciliada")), "y tampoco se le cambian los datos");

    const gasto = await t.expense.findUnique({ where: { id: uno }, select: { amount: true } });
    ok(Number(gasto?.amount) === 100, "no se movio nada");
  });

  await enTransaccion("Con abonos en Pagos no se puede editar", async (tx: never) => {
    const t = tx as unknown as typeof prisma;
    const { uno } = await montarPapel(t);
    await t.supplierPayment.create({
      data: {
        organizationId: ctx.organizationId,
        sucursalId: ctx.sucursalId,
        supplierId: proveedores[0].id,
        expenseId: uno,
        amount: "50",
        paidDate: FECHA,
        createdByUserId: ctx.userId,
      },
    });

    const r = await corregirConceptoDeGasto(t as never, ctx, {
      expenseId: uno,
      productId: conceptos[0].id,
      categoryId: null,
      amount: new Decimal("999"),
      ivaRate: new Decimal("16"),
      comment: null,
    });
    ok(Boolean(r.error?.includes("abonos")), `se rechazo: ${r.error}`);
  });

  await enTransaccion("Dentro de un periodo cerrado no se puede editar", async (tx: never) => {
    const t = tx as unknown as typeof prisma;
    const { uno } = await montarPapel(t);
    const cierre = await t.cierreDePeriodo.create({
      data: {
        organizationId: ctx.organizationId,
        sucursalId: ctx.sucursalId,
        // Tapa la fecha del gasto de prueba.
        hasta: new Date("2026-03-31T00:00:00.000Z"),
        cerradoPorId: ctx.userId,
      },
      select: { id: true },
    });
    creados.cierres.push(cierre.id);

    const r = await corregirConceptoDeGasto(t as never, ctx, {
      expenseId: uno,
      productId: conceptos[0].id,
      categoryId: null,
      amount: new Decimal("999"),
      ivaRate: new Decimal("16"),
      comment: null,
    });
    ok(Boolean(r.error), `se rechazo: ${r.error}`);

    // Sacarlo del periodo cerrado tambien se rechaza: mover un gasto fuera de un cierre lo
    // cambia igual que meterlo.
    const salida = await corregirDatosDelPapel(t as never, ctx, {
      expenseId: uno,
      date: new Date("2026-05-02T00:00:00.000Z"),
      supplierId: proveedores[0].id,
      invoiceFolio: "PRUEBA-A-1",
    });
    ok(Boolean(salida.error), `tampoco se puede sacar del cierre: ${salida.error}`);
  });

  await enTransaccion("Un gasto de otra sucursal no se abre ni se edita", async (tx: never) => {
    const t = tx as unknown as typeof prisma;
    const { uno } = await montarPapel(t);
    const otra = await t.sucursal.findFirst({
      where: { id: { not: ctx.sucursalId } },
      select: { id: true },
    });
    if (!otra) {
      ok(true, "no hay otra sucursal con que probarlo (se omite)");
      return;
    }
    const papel = await cargarPapelDeGasto(otra.id, uno, t);
    ok(papel === null, "desde otra sucursal ni siquiera se puede leer");
    const r = await corregirConceptoDeGasto(t as never, { ...ctx, sucursalId: otra.id }, {
      expenseId: uno,
      productId: conceptos[0].id,
      categoryId: null,
      amount: new Decimal("999"),
      ivaRate: new Decimal("16"),
      comment: null,
    });
    ok(Boolean(r.error), `y editarlo se rechaza: ${r.error}`);
  });

  // La comprobacion que de verdad importa: nada de lo creado sobrevivio. Se pregunta por ID y
  // no por el nombre "PRUEBA-", porque en SQL el guion bajo es comodin y un LIKE mal escrito
  // daria por limpio cualquier resultado.
  console.log("\nNada quedo escrito");
  const [gastos, egresos, cierres] = await Promise.all([
    prisma.expense.count({ where: { id: { in: creados.gastos } } }),
    prisma.accountMovement.count({ where: { id: { in: creados.egresos } } }),
    prisma.cierreDePeriodo.count({ where: { id: { in: creados.cierres } } }),
  ]);
  ok(gastos === 0, `gastos creados que sobrevivieron: ${gastos} de ${creados.gastos.length}`);
  ok(egresos === 0, `egresos que sobrevivieron: ${egresos} de ${creados.egresos.length}`);
  ok(cierres === 0, `cierres que sobrevivieron: ${cierres} de ${creados.cierres.length}`);
  ok(creados.gastos.length > 0, "la prueba si creo cosas (si no, no probo nada)");

  console.log(`\n${fallas === 0 ? "todo bien" : `${fallas} fallas`}`);
  if (fallas > 0) process.exitCode = 1;
}

main().finally(() => prisma.$disconnect());
