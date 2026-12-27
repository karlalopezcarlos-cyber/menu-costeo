/**
 * Quien ve que almacenes.
 *
 * ESCRIBE, pero no deja nada: cada bloque corre dentro de una transaccion que se revienta a
 * proposito al final, y los ayudantes reciben el cliente de ESA transaccion, que es la unica
 * forma de que vean lo que acaban de escribir. Se corre a mano:
 *
 *   npx --no-install tsx --env-file=.env scripts/prueba-almacenes-por-persona.ts
 *
 * Lo que se afirma, y por que:
 *
 *  1. SIN MARCAS VE TODOS. Es la afirmacion que mas vale de todas: es la que hace que aplicar
 *     esto no apague a nadie. Hoy nadie tiene marcas, asi que las 15 sucursales tienen que
 *     seguir viendo exactamente lo mismo que ayer.
 *  2. El dueno no se filtra nunca, aunque le marquen algo. Ve todas las sucursales del negocio;
 *     una pantalla que le ensene la sucursal entera menos un almacen seria peor que inutil.
 *  3. Con marcas, la captura solo ofrece y solo acepta los suyos. Incluye el caso del id
 *     escrito a mano: la pantalla no se lo ofrece, pero el campo viaja en el formulario.
 *  4. Marcas que no son de esta sucursal NO restringen aqui. Marcarle Barra en Jardines no
 *     puede dejarla ciega en Villasur, que es otra sucursal con otros almacenes.
 *  5. Su "Todos" es la suma de los suyos, no la sucursal entera: ni en el saldo, ni en el
 *     kardex, ni en la lista de conteos. Un "Todos" que incluyera la panaderia haria del
 *     permiso un adorno.
 *  6. El cajon de los movimientos sin almacen --la historia anterior a todo esto, que es de la
 *     sucursal entera-- no le toca a quien esta restringida a un almacen que no es el de por
 *     omision. Si su almacen SI es el de por omision, se lo lleva, porque lo absorbe.
 *  7. El permiso del catalogo se otorga y se niega: el dueno siempre, el encargado solo si se
 *     lo marcan a mano, el personal si se lo marcan.
 */
import { prisma } from "../lib/prisma";
import { almacenesVisibles, recortarALoSuyo } from "../lib/almacenes/permiso";
import { almacenesAlCapturar, almacenAlGuardar, almacenesDelNegocio } from "../lib/almacenes/captura";
import {
  SIN_ALMACEN,
  cajonesDeLectura,
  dondeLosAlmacenesVisibles,
  resolverAlmacenDeLectura,
} from "../lib/almacenes/lectura";
import { computeInventarioAlCorte, loadKardexRows } from "../lib/kardex";
import { administraAlmacenes } from "../lib/permissions";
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

  // La sucursal con mas compras: es donde hay inventario de verdad que separar y donde una
  // regresion se ve.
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

  // Una segunda sucursal del mismo negocio, para el caso de las marcas que no son de aqui.
  const otraSuc = await prisma.sucursal.findFirst({
    where: { organizationId: org, isActive: true, id: { not: suc.id } },
    select: { id: true, name: true },
  });

  const comprado = await prisma.purchase.findFirstOrThrow({
    where: { sucursalId: suc.id },
    orderBy: { purchaseDate: "desc" },
    select: { productId: true, product: { select: { name: true, baseUnit: true } } },
  });

  console.log(`Probando en ${suc.name} (${porSucursal[0]._count._all} compras)\n`);

  const marca = `ZZPERSONA-${Date.now()}`;

  /** Prende OPERACION (por omision) y PANADERIA en la sucursal de prueba. */
  async function prenderAlmacenes(tx: Tx) {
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
    return { operacion: operacion.id, panaderia: panaderia.id };
  }

  // --- 1 y 2. La regla de arranque, sin tocar la base ---------------------------------------
  {
    afirmar(
      almacenesVisibles({ role: "STAFF", warehouseIds: [] }) === null,
      "sin marcas quedo restringida: eso apaga a las 15 sucursales el dia del despliegue",
    );
    afirmar(
      almacenesVisibles({ role: "STAFF", warehouseIds: undefined }) === null,
      "una sesion vieja sin el campo quedo restringida",
    );
    afirmar(
      almacenesVisibles({ role: "OWNER", warehouseIds: ["lo-que-sea"] }) === null,
      "al dueno le aplicaron el filtro de almacenes",
    );
    afirmar(
      almacenesVisibles({ role: "SUPERADMIN", warehouseIds: ["lo-que-sea"] }) === null,
      "al superadmin le aplicaron el filtro de almacenes",
    );
    const unoSolo = almacenesVisibles({ role: "STAFF", warehouseIds: ["a"] });
    afirmar(unoSolo !== null && unoSolo.has("a") && unoSolo.size === 1, "una marca no restringio");

    const lista = [{ id: "a" }, { id: "b" }];
    afirmar(recortarALoSuyo(lista, null).length === 2, "sin restriccion se recorto la lista");
    afirmar(
      recortarALoSuyo(lista, new Set(["b"])).map((x) => x.id).join() === "b",
      "el recorte no dejo lo marcado",
    );
    afirmar(
      recortarALoSuyo(lista, new Set(["z"])).length === 2,
      "una marca de otra sucursal dejo la lista en cero en vez de no restringir",
    );
  }

  // --- 3. Con marcas: la captura solo ofrece y solo acepta los suyos -------------------------
  await sinDejarRastro(async (tx) => {
    const { operacion, panaderia } = await prenderAlmacenes(tx);
    const soloPanaderia = new Set([panaderia]);

    const libre = await almacenesAlCapturar(org, suc.id, tx);
    afirmar(libre.almacenes.length === 2, `sin marcas se ofrecieron ${libre.almacenes.length}`);
    afirmar(libre.hayQueElegir, "con dos almacenes no se pidio elegir");

    afirmar(!libre.recortada, "sin marcas se marco la lista como recortada");

    const recortada = await almacenesAlCapturar(org, suc.id, tx, soloPanaderia);
    afirmar(recortada.almacenes.length === 1, `marcada en uno se le ofrecieron ${recortada.almacenes.length}`);
    afirmar(recortada.almacenes[0].id === panaderia, "se le ofrecio un almacen que no es el suyo");
    afirmar(!recortada.hayQueElegir, "con un solo almacen suyo se le pidio elegir");
    // De esto cuelga el letrero de la pantalla: con un solo almacen el filtro no se pinta, y sin
    // letrero nadie sabe que esos numeros son de la panaderia y no de la sucursal.
    afirmar(recortada.recortada, "la lista recortada no quedo marcada como recortada");

    // No se le pregunta, y se estampa el suyo: no el de por omision de la sucursal.
    const sinEscoger = await almacenAlGuardar(org, suc.id, null, tx, soloPanaderia);
    afirmar(!sinEscoger.error, `estampar el unico suyo dio error: ${sinEscoger.error}`);
    afirmar(
      sinEscoger.warehouseId === panaderia,
      "sin escoger se estampo el por omision de la sucursal en vez del suyo",
    );

    // El campo viaja en el formulario: aunque la pantalla no se lo ofrezca, puede escribirlo.
    const aLaFuerza = await almacenAlGuardar(org, suc.id, operacion, tx, soloPanaderia);
    afirmar(!!aLaFuerza.error, "acepto un almacen que esa persona no tiene marcado");

    const elSuyo = await almacenAlGuardar(org, suc.id, panaderia, tx, soloPanaderia);
    afirmar(elSuyo.warehouseId === panaderia, "rechazo el almacen que si es suyo");

    // Y el catalogo del negocio, que es de donde se escoge el almacen de un PLU.
    const delNegocio = await almacenesDelNegocio(org, tx, soloPanaderia);
    afirmar(
      delNegocio.every((a) => a.id === panaderia),
      "el catalogo del negocio le ofrecio almacenes que no tiene marcados",
    );
  });

  // --- 4. Marcas que no son de esta sucursal no restringen aqui ------------------------------
  await sinDejarRastro(async (tx) => {
    await prenderAlmacenes(tx);
    const ajeno = await tx.warehouse.create({
      data: { organizationId: org, name: `${marca}-DE-OTRO-LADO` },
      select: { id: true },
    });
    if (otraSuc) {
      await tx.warehouseSucursal.create({
        data: { warehouseId: ajeno.id, sucursalId: otraSuc.id },
      });
    }

    const aqui = await almacenesAlCapturar(org, suc.id, tx, new Set([ajeno.id]));
    afirmar(
      aqui.almacenes.length === 2,
      `una marca de otra sucursal la dejo con ${aqui.almacenes.length} almacenes aqui`,
    );
    afirmar(aqui.hayQueElegir, "una marca de otra sucursal le quito la pregunta");
    afirmar(!aqui.recortada, "una marca de otra sucursal se reporto como recorte de esta");
  });

  // --- 5 y 6. Lectura: su "Todos" es la suma de los suyos ------------------------------------
  await sinDejarRastro(async (tx) => {
    const { operacion, panaderia } = await prenderAlmacenes(tx);
    const soloPanaderia = new Set([panaderia]);

    // Los cajones: nada mas el suyo, y SIN el cajon de los movimientos sin almacen, que es la
    // historia de la sucursal entera y le toca al almacen por omision.
    const cajones = await cajonesDeLectura(org, suc.id, null, tx, soloPanaderia);
    afirmar(cajones.length === 1, `restringida le salieron ${cajones.length} cajones`);
    afirmar(cajones[0].id === panaderia, "el cajon no es el suyo");
    afirmar(
      !cajones.some((c) => c.id === SIN_ALMACEN),
      "restringida a la panaderia se le dio ademas la historia sin almacen de la sucursal",
    );

    // Si lo suyo ES el por omision, entonces si se lleva los movimientos sin almacen.
    const conElPorOmision = await cajonesDeLectura(org, suc.id, null, tx, new Set([operacion]));
    afirmar(
      conElPorOmision.length === 1 && conElPorOmision[0].absorbeLosSinAlmacen,
      "marcada en el almacen por omision no se quedo con la historia sin almacen",
    );

    // Pedir un almacen que no es suyo no sirve de nada.
    const pedido = await resolverAlmacenDeLectura(org, suc.id, operacion, tx, soloPanaderia);
    afirmar(pedido === null, "un id tecleado a mano le abrio un almacen que no es suyo");
    const elSuyo = await resolverAlmacenDeLectura(org, suc.id, panaderia, tx, soloPanaderia);
    afirmar(elSuyo?.id === panaderia, "no pudo abrir su propio almacen");

    // Una compra a cada almacen, y el saldo de cada quien.
    const folio = 900000 + Math.floor(Math.random() * 90000);
    const comun = {
      organizationId: org,
      sucursalId: suc.id,
      purchaseDate: new Date(`${hoy}T00:00:00.000Z`),
      productId: comprado.productId,
      presentationLabel: "prueba",
      presentationUnit: comprado.product.baseUnit,
      totalPrice: "100",
      computedUnitCost: "10",
    };
    await tx.purchase.create({
      data: { ...comun, folio, presentationQty: "11", warehouseId: panaderia },
    });
    await tx.purchase.create({
      data: { ...comun, folio: folio + 1, presentationQty: "23", warehouseId: operacion },
    });

    const suTodos = await computeInventarioAlCorte(
      org,
      suc.id,
      hoy,
      { visibles: soloPanaderia },
      tx,
    );
    const elTodosDeVerdad = await computeInventarioAlCorte(org, suc.id, hoy, {}, tx);
    const soloOperacion = await computeInventarioAlCorte(
      org,
      suc.id,
      hoy,
      { warehouseId: operacion },
      tx,
    );

    const suyo = saldoDe(suTodos.rows, comprado.productId);
    const completo = saldoDe(elTodosDeVerdad.rows, comprado.productId);
    const deLaOperacion = saldoDe(soloOperacion.rows, comprado.productId);
    afirmar(
      casi(suyo + deLaOperacion, completo),
      `los pedazos no suman: panaderia ${suyo} + operacion ${deLaOperacion} != total ${completo}`,
    );
    afirmar(
      casi(suyo, 11),
      `el "Todos" de quien solo ve la panaderia trajo ${suyo} en vez de las 11 que le entraron`,
    );

    // El kardex, por el mismo camino: su "Todos" no puede traer el movimiento del otro almacen.
    const susFilas = await loadKardexRows(
      org,
      suc.id,
      { articuloId: comprado.productId, dateFrom: hoy, dateTo: hoy, visibles: soloPanaderia },
      tx,
    );
    const todasLasFilas = await loadKardexRows(
      org,
      suc.id,
      { articuloId: comprado.productId, dateFrom: hoy, dateTo: hoy },
      tx,
    );
    afirmar(
      susFilas.some((f) => casi(f.qtyDelta, 11)),
      "el kardex no le trajo su propia compra",
    );
    afirmar(
      !susFilas.some((f) => casi(f.qtyDelta, 23)),
      "el kardex le trajo la compra del almacen que no ve",
    );
    afirmar(
      todasLasFilas.some((f) => casi(f.qtyDelta, 23)),
      "sin restriccion el kardex perdio una compra: la prueba estaria midiendo mal",
    );
    // El orden importa: los pedazos llegan uno por almacen y pegarlos sin reordenar dejaria el
    // kardex agrupado por almacen en vez de por fecha.
    const sinRestriccion = await loadKardexRows(
      org,
      suc.id,
      { articuloId: comprado.productId, dateFrom: "2000-01-01", dateTo: hoy, visibles: null },
      tx,
    );
    const enOrden = sinRestriccion.every(
      (f, i) => i === 0 || sinRestriccion[i - 1].dateValue <= f.dateValue,
    );
    afirmar(enOrden, "el kardex quedo desordenado");
  });

  // --- 5b. La lista de conteos ---------------------------------------------------------------
  await sinDejarRastro(async (tx) => {
    const { operacion, panaderia } = await prenderAlmacenes(tx);
    const fecha = new Date(`${hoy}T00:00:00.000Z`);
    await tx.inventoryCount.create({
      data: { organizationId: org, sucursalId: suc.id, date: fecha, warehouseId: panaderia },
    });
    await tx.inventoryCount.create({
      data: { organizationId: org, sucursalId: suc.id, date: fecha, warehouseId: operacion },
    });

    const filtro = await dondeLosAlmacenesVisibles(org, suc.id, new Set([panaderia]), tx);
    const suyos = await tx.inventoryCount.findMany({
      where: { sucursalId: suc.id, date: fecha, AND: [filtro] },
      select: { warehouseId: true },
    });
    afirmar(suyos.length === 1, `vio ${suyos.length} conteos del dia en vez de solo el suyo`);
    afirmar(suyos[0]?.warehouseId === panaderia, "el conteo que vio no es el de su almacen");

    const sinFiltro = await dondeLosAlmacenesVisibles(org, suc.id, null, tx);
    afirmar(
      Object.keys(sinFiltro).length === 0,
      "sin restriccion se armo un filtro: eso le cuesta una consulta a cada pantalla",
    );
  });

  // --- 7. El permiso del catalogo ------------------------------------------------------------
  {
    afirmar(administraAlmacenes("OWNER", []), "el dueno no pudo administrar almacenes");
    afirmar(administraAlmacenes("SUPERADMIN", []), "el superadmin no pudo administrar almacenes");
    afirmar(
      !administraAlmacenes("MANAGER", []),
      "el encargado heredo el permiso de almacenes sin que se lo dieran",
    );
    afirmar(
      administraAlmacenes("MANAGER", ["MANAGE_WAREHOUSES"]),
      "al encargado no le sirvio el permiso que si le dieron",
    );
    afirmar(!administraAlmacenes("STAFF", []), "el personal pudo administrar almacenes sin permiso");
    afirmar(
      administraAlmacenes("STAFF", ["MANAGE_WAREHOUSES"]),
      "al personal no le sirvio el permiso que si le dieron",
    );
    afirmar(
      !administraAlmacenes("STAFF", ["CLOSE_PERIOD"]),
      "otro permiso abrio el catalogo de almacenes",
    );
  }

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
