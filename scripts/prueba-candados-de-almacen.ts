/**
 * Los candados del catalogo de almacenes: que no se pueda esconder existencia.
 *
 * ESCRIBE, pero no deja nada: cada bloque corre dentro de una transaccion que se revienta a
 * proposito al final, y los ayudantes reciben el cliente de ESA transaccion, que es la unica
 * forma de que vean lo que acaban de escribir. Se corre a mano:
 *
 *   npx --no-install tsx --env-file=.env scripts/prueba-candados-de-almacen.ts
 *
 * Lo que se afirma, y por que:
 *
 *  1. Un almacen vacio se apaga sin preguntar nada. El candado no puede volverse un estorbo
 *     para el caso normal, que es dar de alta uno y arrepentirse.
 *  2. Un almacen CON existencia no se apaga, y el mensaje dice en que sucursal y que articulos.
 *     Apagarlo lo saca de la lista de la sucursal y su mercancia deja de sumar: el saldo baja y
 *     en ningun lado dice por que. Un "no se puede" a secas obligaria a adivinar que vaciar.
 *  3. Volver a prenderlo nunca pregunta: devolver existencia a la vista no es el problema.
 *  4. Quitarle el almacen a una sucursal con existencia tampoco se puede, y se pregunta solo por
 *     ESA sucursal: lo que tenga en las demas no estorba para quitarselo a esta.
 *  5. El por omision se puede PONER la primera vez y se puede QUITAR, pero no se puede MOVER de
 *     un almacen a otro cuando hay historia sin almacen. Ponerlo es justo la migracion que se
 *     busca; quitarlo deja la historia en el cajon "Sin almacen", que sigue sumando; moverlo se
 *     lleva meses de compras de un almacen al otro en silencio.
 *  6. Sin historia sin almacen --una sucursal recien dada de alta-- moverlo si se puede: ahi no
 *     hay nada que mover de lugar.
 */
import { prisma } from "../lib/prisma";
import {
  existenciaEnElAlmacen,
  puedeCambiarElPorOmision,
  puedeVaciarseElAlmacen,
} from "../lib/almacenes/candados";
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

async function main() {
  const hoy = todayDateInputValue();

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

  const marca = `ZZCANDADO-${Date.now()}`;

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

  /** Mete algo a un almacen, para que deje de estar vacio. */
  async function meterUnaCompra(tx: Tx, warehouseId: string, cantidad: string) {
    await tx.purchase.create({
      data: {
        organizationId: org,
        sucursalId: suc.id,
        folio: 900000 + Math.floor(Math.random() * 90000),
        purchaseDate: new Date(`${hoy}T00:00:00.000Z`),
        productId: comprado.productId,
        presentationLabel: "prueba",
        presentationQty: cantidad,
        presentationUnit: comprado.product.baseUnit,
        totalPrice: "100",
        computedUnitCost: "10",
        warehouseId,
      },
    });
  }

  // --- 1, 2 y 3. Apagar un almacen -----------------------------------------------------------
  await sinDejarRastro(async (tx) => {
    const { panaderia } = await prenderAlmacenes(tx);

    const vacio = await puedeVaciarseElAlmacen(org, panaderia, null, tx);
    afirmar(!vacio.error, `un almacen vacio no se dejo apagar: ${vacio.error}`);

    await meterUnaCompra(tx, panaderia, "9");

    const lleno = await puedeVaciarseElAlmacen(org, panaderia, null, tx);
    afirmar(!!lleno.error, "se dejo apagar un almacen con existencia adentro");
    afirmar(
      (lleno.error ?? "").includes(suc.name),
      `el mensaje no dice en que sucursal estorba: ${lleno.error}`,
    );
    afirmar(
      (lleno.error ?? "").includes(comprado.product.name),
      `el mensaje no nombra lo que hay que vaciar: ${lleno.error}`,
    );

    const detalle = await existenciaEnElAlmacen(org, panaderia, null, tx);
    afirmar(detalle.length === 1, `la existencia que estorba salio en ${detalle.length} sucursales`);
    afirmar(
      detalle[0]?.articulos.includes(comprado.product.name),
      "el detalle no trae el articulo que se metio",
    );
  });

  // --- 4. Quitarle el almacen a una sucursal ---------------------------------------------------
  await sinDejarRastro(async (tx) => {
    const { panaderia } = await prenderAlmacenes(tx);
    await meterUnaCompra(tx, panaderia, "4");

    const aEsta = await puedeVaciarseElAlmacen(org, panaderia, [suc.id], tx);
    afirmar(!!aEsta.error, "se dejo quitar de la sucursal un almacen con existencia");

    // Y preguntando por una sucursal que no lo tiene: no estorba nada, porque ahi no hay nada.
    const otra = await prisma.sucursal.findFirst({
      where: { organizationId: org, id: { not: suc.id } },
      select: { id: true },
    });
    if (otra) {
      const aLaOtra = await puedeVaciarseElAlmacen(org, panaderia, [otra.id], tx);
      afirmar(!aLaOtra.error, `preguntando por otra sucursal estorbo igual: ${aLaOtra.error}`);
    }
  });

  // --- 5. Mover el almacen por omision ---------------------------------------------------------
  await sinDejarRastro(async (tx) => {
    const { operacion, panaderia } = await prenderAlmacenes(tx);

    const ponerlo = await puedeCambiarElPorOmision(org, suc.id, null, operacion, tx);
    afirmar(!ponerlo.error, `ponerlo por primera vez se nego: ${ponerlo.error}`);

    const quitarlo = await puedeCambiarElPorOmision(org, suc.id, operacion, null, tx);
    afirmar(!quitarlo.error, `quitarlo se nego: ${quitarlo.error}`);

    const elMismo = await puedeCambiarElPorOmision(org, suc.id, operacion, operacion, tx);
    afirmar(!elMismo.error, "dejarlo igual se nego");

    const moverlo = await puedeCambiarElPorOmision(org, suc.id, operacion, panaderia, tx);
    afirmar(!!moverlo.error, "se dejo mover el por omision de una sucursal con historia");
    afirmar(
      (moverlo.error ?? "").includes("sin almacen"),
      `el mensaje no explica que es lo que se movería: ${moverlo.error}`,
    );
  });

  // --- 6. Una sucursal sin historia si lo puede mover -------------------------------------------
  await sinDejarRastro(async (tx) => {
    const nueva = await tx.sucursal.create({
      data: { organizationId: org, name: `${marca}-SUCURSAL` },
      select: { id: true },
    });
    const a = await tx.warehouse.create({
      data: { organizationId: org, name: `${marca}-A` },
      select: { id: true },
    });
    const b = await tx.warehouse.create({
      data: { organizationId: org, name: `${marca}-B` },
      select: { id: true },
    });

    const moverlo = await puedeCambiarElPorOmision(org, nueva.id, a.id, b.id, tx);
    afirmar(
      !moverlo.error,
      `una sucursal sin historia no pudo mover su por omision: ${moverlo.error}`,
    );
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
