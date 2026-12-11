/**
 * Almacenes: que los candados aguanten.
 *
 * ESCRIBE, pero no deja nada: cada bloque corre dentro de una transaccion que se revienta a
 * proposito al final. Se corre a mano:
 *
 *   npx --no-install tsx --env-file=.env scripts/prueba-almacenes.ts
 *
 * Cada comprobacion que DEBE fallar va en su propia transaccion, y no por gusto: en Postgres,
 * en cuanto un comando falla dentro de una transaccion, todos los demas se rechazan hasta que
 * termina. Meter "esto debe chocar" y "y luego esto debe funcionar" en la misma transaccion no
 * prueba nada, nada mas truena.
 */
import { prisma } from "../lib/prisma";

let ok = 0;
const fallas: string[] = [];
function afirmar(condicion: boolean, mensaje: string) {
  if (condicion) ok++;
  else fallas.push(mensaje);
}

const SE_REVIENTA = "rollback a proposito";

/** Corre algo contra la base y lo deshace siempre, pase lo que pase. */
async function sinDejarRastro<T>(fn: (tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0]) => Promise<T>) {
  try {
    await prisma.$transaction(async (tx) => {
      await fn(tx);
      throw new Error(SE_REVIENTA);
    });
  } catch (e) {
    if (!(e instanceof Error) || e.message !== SE_REVIENTA) throw e;
  }
}

async function main() {
  const org = await prisma.organization.findFirst({
    where: { sucursales: { some: {} } },
    select: { id: true, name: true, sucursales: { select: { id: true, name: true }, take: 1 } },
  });
  if (!org || org.sucursales.length === 0) {
    console.log("No hay negocio con sucursales; nada que probar.");
    return;
  }
  const [suc] = org.sucursales;
  const nombre = `ZZPRUEBA-${Date.now()}`;
  const creados: string[] = [];

  // --- Nombre repetido dentro del mismo negocio: lo rechaza la base, no la pantalla ---------
  await sinDejarRastro(async (tx) => {
    const a = await tx.warehouse.create({ data: { organizationId: org.id, name: nombre }, select: { id: true } });
    creados.push(a.id);
    let choco = false;
    try {
      await tx.warehouse.create({ data: { organizationId: org.id, name: nombre } });
    } catch {
      choco = true;
    }
    afirmar(choco, "se pudo crear un segundo almacen con el mismo nombre en el mismo negocio");
  });

  // --- El mismo almacen enlazado dos veces a la misma sucursal: tampoco --------------------
  await sinDejarRastro(async (tx) => {
    const a = await tx.warehouse.create({ data: { organizationId: org.id, name: nombre }, select: { id: true } });
    creados.push(a.id);
    await tx.warehouseSucursal.create({ data: { warehouseId: a.id, sucursalId: suc.id } });
    let choco = false;
    try {
      await tx.warehouseSucursal.create({ data: { warehouseId: a.id, sucursalId: suc.id } });
    } catch {
      choco = true;
    }
    afirmar(choco, "se pudo enlazar dos veces el mismo almacen a la misma sucursal");
  });

  // --- El apuntador por omision ------------------------------------------------------------
  await sinDejarRastro(async (tx) => {
    const a = await tx.warehouse.create({ data: { organizationId: org.id, name: nombre }, select: { id: true } });
    creados.push(a.id);
    await tx.warehouseSucursal.create({ data: { warehouseId: a.id, sucursalId: suc.id } });
    await tx.sucursal.update({ where: { id: suc.id }, data: { defaultWarehouseId: a.id } });

    afirmar(
      (await tx.sucursal.findUniqueOrThrow({ where: { id: suc.id }, select: { defaultWarehouseId: true } }))
        .defaultWarehouseId === a.id,
      "no se guardo el almacen por omision",
    );

    // Lo que de verdad importa: quitar el ENLACE no limpia solo el apuntador -son tablas
    // distintas y la llave foranea no las conoce-, asi que la accion tiene que hacerlo a mano.
    // Si algun dia la base empezara a limpiarlo sola, este renglon se pone rojo y avisa que el
    // codigo de `cambiarSucursal` ya sobra.
    await tx.warehouseSucursal.deleteMany({ where: { warehouseId: a.id, sucursalId: suc.id } });
    afirmar(
      (await tx.sucursal.findUniqueOrThrow({ where: { id: suc.id }, select: { defaultWarehouseId: true } }))
        .defaultWarehouseId === a.id,
      "la base limpio sola el apuntador por omision: el candado de cambiarSucursal ya no hace falta",
    );
  });

  // --- Borrar el almacen SI arrastra sus enlaces y deja el apuntador en nulo ---------------
  await sinDejarRastro(async (tx) => {
    const a = await tx.warehouse.create({ data: { organizationId: org.id, name: nombre }, select: { id: true } });
    creados.push(a.id);
    await tx.warehouseSucursal.create({ data: { warehouseId: a.id, sucursalId: suc.id } });
    await tx.sucursal.update({ where: { id: suc.id }, data: { defaultWarehouseId: a.id } });

    await tx.warehouse.delete({ where: { id: a.id } });

    afirmar(
      (await tx.warehouseSucursal.count({ where: { warehouseId: a.id } })) === 0,
      "quedaron enlaces colgando de un almacen borrado",
    );
    const despues = await tx.sucursal.findUniqueOrThrow({
      where: { id: suc.id },
      select: { defaultWarehouseId: true },
    });
    afirmar(
      despues.defaultWarehouseId === null,
      `la sucursal quedo apuntando por omision a un almacen que ya no existe (${despues.defaultWarehouseId})`,
    );
  });

  // --- Y que de verdad no quedo nada -------------------------------------------------------
  //
  // Se comprueba por id y no por nombre a proposito: en SQL el guion bajo es comodin dentro de
  // LIKE, asi que un `startsWith` con guiones bajos matchea medio catalogo y da un falso
  // positivo. Los ids no tienen ese problema.
  const sobrantes = await prisma.warehouse.count({ where: { id: { in: creados } } });
  afirmar(sobrantes === 0, `la prueba dejo ${sobrantes} almacenes en la base`);

  const sucursalLimpia = await prisma.sucursal.findUniqueOrThrow({
    where: { id: suc.id },
    select: { defaultWarehouseId: true },
  });
  afirmar(
    sucursalLimpia.defaultWarehouseId === null ||
      !creados.includes(sucursalLimpia.defaultWarehouseId ?? ""),
    "la sucursal quedo apuntando a un almacen que invento la prueba",
  );

  console.log(`\n${ok + fallas.length} comprobaciones, ${fallas.length} fallas.`);
  for (const f of fallas) console.log(`  FALLA ${f}`);
  if (fallas.length) process.exitCode = 1;
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
