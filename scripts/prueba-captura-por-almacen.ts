/**
 * La captura por almacen: a quien se le pregunta, que se valida y que se congela.
 *
 * ESCRIBE, pero no deja nada: cada bloque corre dentro de una transaccion que se revienta a
 * proposito al final, y los ayudantes reciben el cliente de ESA transaccion, que es la unica
 * forma de que vean lo que acaban de escribir. Se corre a mano:
 *
 *   npx --no-install tsx --env-file=.env scripts/prueba-captura-por-almacen.ts
 *
 * Lo que se afirma, y por que:
 *
 *  1. Sin almacenes no se pregunta y no se guarda nada. Es el caso de los siete negocios de hoy:
 *     la captura tiene que verse y comportarse exactamente igual que siempre.
 *  2. Con UN almacen tampoco se pregunta, pero se estampa. Si se preguntara, quien captura
 *     perderia un clic diario en una lista de un solo renglon; si no se estampara, el dato
 *     quedaria en blanco y la pantalla de Almacenes seria decorativa.
 *  3. Con DOS o mas es obligatorio. Dejarlo opcional es la peor de las tres: los movimientos sin
 *     almacen se van al por omision y el saldo de la panaderia es mentira sin que nadie lo note.
 *  4. Un id que no es de esa sucursal se RECHAZA. Es un campo que quien captura puede escribir a
 *     mano; tomarlo tal cual dejaria meter una compra al almacen de otro negocio.
 *  5. En una compra de varios renglones cada uno puede ir a un almacen distinto. Es el caso que
 *     pidio todo esto: una sola nota del proveedor con harina para la panaderia y refresco para
 *     la barra.
 *  6. La venta congela el almacen del PLU, y si la sucursal NO tiene ese almacen la venta se
 *     guarda sin almacen. Sin esta ultima regla, un PLU clasificado en PANADERIA vendido en una
 *     sucursal sin panaderia quedaria fuera de todos los cajones de lectura y su consumo
 *     desapareceria del saldo sin dejar rastro.
 */
import { prisma } from "../lib/prisma";
import {
  almacenesAlCapturar,
  almacenAlGuardar,
  almacenesAlGuardarRenglones,
  almacenDeLaVenta,
  tamizDeAlmacenesDeLaVenta,
} from "../lib/almacenes/captura";
import { recetasDelAlmacen, resolverAlmacenDeLectura } from "../lib/almacenes/lectura";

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
      { timeout: 120_000, maxWait: 20_000 },
    );
  } catch (e) {
    if (!(e instanceof Error) || e.message !== SE_REVIENTA) throw e;
  }
}

async function main() {
  const suc = await prisma.sucursal.findFirstOrThrow({
    where: { isActive: true },
    select: { id: true, name: true, organizationId: true, defaultWarehouseId: true },
  });
  const org = suc.organizationId;
  console.log(`Sucursal de prueba: ${suc.name}\n`);

  // --- 1. Sin almacenes: no se pregunta y no se guarda nada ---------------------------------
  await sinDejarRastro(async (tx) => {
    // Se parte de limpio aunque la sucursal ya tenga almacenes configurados: asi el bloque mide
    // la regla y no el estado en que quedo la base.
    await tx.sucursal.update({ where: { id: suc.id }, data: { defaultWarehouseId: null } });
    await tx.warehouseSucursal.deleteMany({ where: { sucursalId: suc.id } });

    const { almacenes, hayQueElegir, porOmisionId } = await almacenesAlCapturar(org, suc.id, tx);
    afirmar(almacenes.length === 0, `sin almacenes devolvio ${almacenes.length}`);
    afirmar(!hayQueElegir, "sin almacenes pidio elegir");
    afirmar(porOmisionId === null, "sin almacenes trajo un por omision");

    const guardar = await almacenAlGuardar(org, suc.id, null, tx);
    afirmar(!guardar.error, `sin almacenes dio error: ${guardar.error}`);
    afirmar(guardar.warehouseId === null, "sin almacenes estampo un almacen");

    // Y aunque llegue un id: no hay almacenes, no se guarda nada.
    const conBasura = await almacenAlGuardar(org, suc.id, "id-inventado", tx);
    afirmar(conBasura.warehouseId === null, "sin almacenes acepto un id inventado");
  });

  // --- 2. Un solo almacen: no se pregunta, pero se estampa -----------------------------------
  await sinDejarRastro(async (tx) => {
    await tx.warehouseSucursal.deleteMany({ where: { sucursalId: suc.id } });
    const operacion = await tx.warehouse.create({
      data: { organizationId: org, name: `PRUEBA OPERACION ${Date.now()}` },
    });
    await tx.warehouseSucursal.create({
      data: { warehouseId: operacion.id, sucursalId: suc.id },
    });
    await tx.sucursal.update({
      where: { id: suc.id },
      data: { defaultWarehouseId: operacion.id },
    });

    const { almacenes, hayQueElegir, porOmisionId } = await almacenesAlCapturar(org, suc.id, tx);
    afirmar(almacenes.length === 1, `con uno devolvio ${almacenes.length}`);
    afirmar(!hayQueElegir, "con un solo almacen pidio elegir");
    afirmar(porOmisionId === operacion.id, "el por omision no es el unico almacen");
    afirmar(almacenes[0].esElPorOmision, "el unico almacen no quedo marcado como por omision");

    // No se pregunta...
    const guardar = await almacenAlGuardar(org, suc.id, null, tx);
    afirmar(!guardar.error, `con un almacen dio error: ${guardar.error}`);
    // ...pero se estampa.
    afirmar(
      guardar.warehouseId === operacion.id,
      `con un almacen no lo estampo: ${guardar.warehouseId}`,
    );
  });

  // --- 3 y 4. Dos almacenes: obligatorio, y el id se valida ----------------------------------
  await sinDejarRastro(async (tx) => {
    await tx.warehouseSucursal.deleteMany({ where: { sucursalId: suc.id } });
    const sello = Date.now();
    const operacion = await tx.warehouse.create({
      data: { organizationId: org, name: `PRUEBA OPERACION ${sello}` },
    });
    const panaderia = await tx.warehouse.create({
      data: { organizationId: org, name: `PRUEBA PANADERIA ${sello}` },
    });
    await tx.warehouseSucursal.createMany({
      data: [
        { warehouseId: operacion.id, sucursalId: suc.id },
        { warehouseId: panaderia.id, sucursalId: suc.id },
      ],
    });
    await tx.sucursal.update({
      where: { id: suc.id },
      data: { defaultWarehouseId: operacion.id },
    });

    const { almacenes, hayQueElegir } = await almacenesAlCapturar(org, suc.id, tx);
    afirmar(almacenes.length === 2, `con dos devolvio ${almacenes.length}`);
    afirmar(hayQueElegir, "con dos almacenes no pidio elegir");

    // Obligatorio: no se puede capturar sin escoger.
    const sinEscoger = await almacenAlGuardar(org, suc.id, null, tx);
    afirmar(!!sinEscoger.error, "con dos almacenes dejo capturar sin escoger");
    afirmar(sinEscoger.warehouseId === undefined, "con dos almacenes estampo uno sin que escogieran");

    // Escogido: pasa tal cual.
    const escogido = await almacenAlGuardar(org, suc.id, panaderia.id, tx);
    afirmar(!escogido.error, `escoger panaderia dio error: ${escogido.error}`);
    afirmar(escogido.warehouseId === panaderia.id, "no estampo el almacen escogido");

    // Un almacen del MISMO negocio pero de otra sucursal: tambien se rechaza. Este es el caso
    // dificil; el id existe y es de la organizacion, solo que no de aqui.
    const ajeno = await tx.warehouse.create({
      data: { organizationId: org, name: `PRUEBA AJENO ${sello}` },
    });
    const conAjeno = await almacenAlGuardar(org, suc.id, ajeno.id, tx);
    afirmar(!!conAjeno.error, "acepto un almacen que no es de esta sucursal");

    // --- 5. Una compra reparte sus renglones entre los dos almacenes ---
    const renglones = await almacenesAlGuardarRenglones(
      org,
      suc.id,
      [panaderia.id, operacion.id, panaderia.id],
      tx,
    );
    afirmar(!renglones.error, `repartir renglones dio error: ${renglones.error}`);
    afirmar(
      JSON.stringify(renglones.warehouseIds) ===
        JSON.stringify([panaderia.id, operacion.id, panaderia.id]),
      `los renglones no respetaron su almacen: ${JSON.stringify(renglones.warehouseIds)}`,
    );

    // Un renglon en blanco tumba la compra entera: media compra bien clasificada y media no es
    // peor que no dejar guardar, porque nadie se entera de cual mitad es cual.
    const incompleta = await almacenesAlGuardarRenglones(org, suc.id, [panaderia.id, null], tx);
    afirmar(!!incompleta.error, "dejo guardar una compra con un renglon sin almacen");

    // Y un renglon con un id ajeno tambien.
    const conRenglonAjeno = await almacenesAlGuardarRenglones(
      org,
      suc.id,
      [panaderia.id, ajeno.id],
      tx,
    );
    afirmar(!!conRenglonAjeno.error, "acepto un renglon con un almacen de otra sucursal");

    // --- 6. La venta congela el almacen del PLU ---
    const dePanaderia = await almacenDeLaVenta(org, suc.id, panaderia.id, tx);
    afirmar(dePanaderia === panaderia.id, "la venta no congelo el almacen del PLU");

    const sinAlmacen = await almacenDeLaVenta(org, suc.id, null, tx);
    afirmar(sinAlmacen === null, "un PLU sin almacen estampo uno");

    // La regla que evita que una venta se pierda: el PLU apunta a un almacen que ESTA sucursal
    // no tiene, asi que la venta se guarda sin almacen y cae en el cajon por omision.
    const deOtraSucursal = await almacenDeLaVenta(org, suc.id, ajeno.id, tx);
    afirmar(
      deOtraSucursal === null,
      `la venta se quedo con un almacen que esta sucursal no tiene: ${deOtraSucursal}`,
    );

    // El tamiz por lote dice lo mismo que el de uno en uno.
    const tamiz = await tamizDeAlmacenesDeLaVenta(org, suc.id, tx);
    afirmar(tamiz(panaderia.id) === panaderia.id, "el tamiz perdio un almacen bueno");
    afirmar(tamiz(ajeno.id) === null, "el tamiz dejo pasar un almacen ajeno");
    afirmar(tamiz(null) === null, "el tamiz invento un almacen");
  });

  // --- 7. El conteo se separa por almacen, no solo por fecha --------------------------------
  await sinDejarRastro(async (tx) => {
    await tx.warehouseSucursal.deleteMany({ where: { sucursalId: suc.id } });
    const sello = Date.now();
    const operacion = await tx.warehouse.create({
      data: { organizationId: org, name: `PRUEBA OPERACION ${sello}` },
    });
    const panaderia = await tx.warehouse.create({
      data: { organizationId: org, name: `PRUEBA PANADERIA ${sello}` },
    });
    await tx.warehouseSucursal.createMany({
      data: [
        { warehouseId: operacion.id, sucursalId: suc.id },
        { warehouseId: panaderia.id, sucursalId: suc.id },
      ],
    });

    // Una fecha lejana para no toparse con un conteo de verdad.
    const fecha = new Date("2099-06-15T00:00:00Z");
    const deOperacion = await tx.inventoryCount.create({
      data: {
        organizationId: org,
        sucursalId: suc.id,
        warehouseId: operacion.id,
        date: fecha,
      },
    });
    const dePanaderia = await tx.inventoryCount.create({
      data: {
        organizationId: org,
        sucursalId: suc.id,
        warehouseId: panaderia.id,
        date: fecha,
      },
    });
    afirmar(
      deOperacion.id !== dePanaderia.id,
      "los dos conteos del mismo dia quedaron en uno solo",
    );

    // Y la busqueda que usa la pantalla encuentra el de cada almacen, no el primero del dia.
    // Sin el almacen en la llave, levantar el conteo de la panaderia abria el de la operacion y
    // acababas sobrescribiendole las cantidades.
    const buscado = await tx.inventoryCount.findFirst({
      where: { sucursalId: suc.id, date: fecha, warehouseId: panaderia.id },
    });
    afirmar(buscado?.id === dePanaderia.id, "la busqueda por almacen trajo el conteo equivocado");

    const buscadoSinAlmacen = await tx.inventoryCount.findFirst({
      where: { sucursalId: suc.id, date: fecha, warehouseId: null },
    });
    afirmar(
      buscadoSinAlmacen === null,
      "buscar el conteo sin almacen trajo uno que si tiene almacen",
    );
  });

  // --- 8. Que PLUs se descuentan del almacen que se esta mirando ----------------------------
  // Es la regla que reparte el consumo que el punto de venta lleva HOY, que viene del reporte del
  // Analytics y no trae almacen. Sin ella, filtrar Existencias por panaderia le restaria el
  // consumo del dia de TODA la sucursal a la existencia de la panaderia.
  await sinDejarRastro(async (tx) => {
    await tx.warehouseSucursal.deleteMany({ where: { sucursalId: suc.id } });
    const sello = Date.now();
    const operacion = await tx.warehouse.create({
      data: { organizationId: org, name: `PRUEBA OPERACION ${sello}` },
    });
    const panaderia = await tx.warehouse.create({
      data: { organizationId: org, name: `PRUEBA PANADERIA ${sello}` },
    });
    await tx.warehouseSucursal.createMany({
      data: [
        { warehouseId: operacion.id, sucursalId: suc.id },
        { warehouseId: panaderia.id, sucursalId: suc.id },
      ],
    });
    await tx.sucursal.update({
      where: { id: suc.id },
      data: { defaultWarehouseId: operacion.id },
    });

    // Un PLU en cada lado, y uno sin clasificar.
    const enPanaderia = await tx.recipe.create({
      data: {
        organization: { connect: { id: org } },
        sucursal: { connect: { id: suc.id } },
        name: `PRUEBA PAN ${sello}`,
        isMenuItem: true,
        yieldQty: "1",
        yieldUnit: "PIECE",
        warehouse: { connect: { id: panaderia.id } },
      },
    });
    const enOperacion = await tx.recipe.create({
      data: {
        organization: { connect: { id: org } },
        sucursal: { connect: { id: suc.id } },
        name: `PRUEBA PLATILLO ${sello}`,
        isMenuItem: true,
        yieldQty: "1",
        yieldUnit: "PIECE",
        warehouse: { connect: { id: operacion.id } },
      },
    });
    const sinClasificar = await tx.recipe.create({
      data: {
        organization: { connect: { id: org } },
        sucursal: { connect: { id: suc.id } },
        name: `PRUEBA SIN ALMACEN ${sello}`,
        isMenuItem: true,
        yieldQty: "1",
        yieldUnit: "PIECE",
      },
    });

    const todos = await recetasDelAlmacen(org, null, tx);
    afirmar(todos === null, "mirando todos los almacenes se puso a filtrar recetas de todas formas");

    const dePanaderia = await resolverAlmacenDeLectura(org, suc.id, panaderia.id, tx);
    const recetasPan = await recetasDelAlmacen(org, dePanaderia, tx);
    afirmar(!!recetasPan?.has(enPanaderia.id), "el PLU de la panaderia no cuenta en la panaderia");
    afirmar(!recetasPan?.has(enOperacion.id), "el PLU de la operacion cuenta en la panaderia");
    afirmar(
      !recetasPan?.has(sinClasificar.id),
      "un PLU sin clasificar cuenta en la panaderia, que no es el almacen por omision",
    );

    // El por omision se lleva ademas los PLU sin clasificar: son los de antes de que esto
    // existiera y su consumo siempre salio de ahi.
    const deOperacion = await resolverAlmacenDeLectura(org, suc.id, operacion.id, tx);
    const recetasOp = await recetasDelAlmacen(org, deOperacion, tx);
    afirmar(!!recetasOp?.has(enOperacion.id), "el PLU de la operacion no cuenta en la operacion");
    afirmar(
      !!recetasOp?.has(sinClasificar.id),
      "el PLU sin clasificar no cayo en el almacen por omision",
    );
    afirmar(!recetasOp?.has(enPanaderia.id), "el PLU de la panaderia cuenta en la operacion");
  });

  console.log(`\n${ok} afirmaciones pasaron.`);
  if (fallas.length > 0) {
    console.log(`\n${fallas.length} FALLARON:`);
    for (const f of fallas) console.log(`  - ${f}`);
    process.exitCode = 1;
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
