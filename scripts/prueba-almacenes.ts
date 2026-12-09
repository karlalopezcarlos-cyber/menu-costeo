/**
 * Almacenes: que los candados aguanten.
 *
 * ESTA PRUEBA ESCRIBE. Crea un almacen de usar y tirar dentro de una transaccion y la revienta
 * a proposito al final, asi que no deja nada: ni el almacen, ni sus enlaces, ni el apuntador
 * por omision. Aun asi se corre a mano y nunca sola, porque la base es la de produccion.
 *
 *   npx --no-install tsx --env-file=.env scripts/prueba-almacenes.ts
 *
 * Lo que se afirma no es que se pueda crear un almacen -eso se ve en la pantalla- sino lo que
 * NO se puede hacer: dejar una sucursal apuntando por omision a un almacen que ya no tiene,
 * repetir un nombre, o alcanzar el almacen de otro negocio con un id prestado.
 */
import { prisma } from "../lib/prisma";

let ok = 0;
const fallas: string[] = [];
function afirmar(condicion: boolean, mensaje: string) {
  if (condicion) ok++;
  else fallas.push(mensaje);
}

const SE_REVIENTA = "rollback a proposito";

async function main() {
  const org = await prisma.organization.findFirst({
    where: { sucursales: { some: {} } },
    select: { id: true, name: true, sucursales: { select: { id: true, name: true }, take: 2 } },
  });
  if (!org || org.sucursales.length === 0) {
    console.log("No hay negocio con sucursales; nada que probar.");
    return;
  }
  const [suc] = org.sucursales;
  const nombre = `__PRUEBA_${Date.now()}`;

  try {
    await prisma.$transaction(async (tx) => {
      const a = await tx.warehouse.create({
        data: { organizationId: org.id, name: nombre },
        select: { id: true },
      });

      // Nombre repetido dentro del mismo negocio: lo tiene que rechazar la base, no la pantalla.
      let choco = false;
      try {
        await tx.warehouse.create({ data: { organizationId: org.id, name: nombre } });
      } catch {
        choco = true;
      }
      afirmar(choco, "se pudo crear un segundo almacen con el mismo nombre en el mismo negocio");

      await tx.warehouseSucursal.create({ data: { warehouseId: a.id, sucursalId: suc.id } });

      // El mismo par dos veces tampoco.
      let choco2 = false;
      try {
        await tx.warehouseSucursal.create({ data: { warehouseId: a.id, sucursalId: suc.id } });
      } catch {
        choco2 = true;
      }
      afirmar(choco2, "se pudo enlazar dos veces el mismo almacen a la misma sucursal");

      await tx.sucursal.update({ where: { id: suc.id }, data: { defaultWarehouseId: a.id } });
      const conOmision = await tx.sucursal.findUnique({
        where: { id: suc.id },
        select: { defaultWarehouseId: true },
      });
      afirmar(conOmision?.defaultWarehouseId === a.id, "no se guardo el almacen por omision");

      // Lo que de verdad importa: al borrar el enlace, la llave foranea NO limpia sola el
      // apuntador por omision -son tablas distintas-, asi que la accion tiene que hacerlo.
      // Si esto cambia algun dia, aqui se nota.
      await tx.warehouseSucursal.deleteMany({ where: { warehouseId: a.id, sucursalId: suc.id } });
      const huerfano = await tx.sucursal.findUnique({
        where: { id: suc.id },
        select: { defaultWarehouseId: true },
      });
      afirmar(
        huerfano?.defaultWarehouseId === a.id,
        "la base limpio sola el apuntador por omision: la accion ya no necesita hacerlo y el comentario de cambiarSucursal esta de mas",
      );

      // Borrar el almacen SI tiene que arrastrar sus enlaces (onDelete: Cascade) y dejar el
      // apuntador en nulo (onDelete: SetNull), para que no quede una sucursal apuntando a nada.
      await tx.sucursal.update({ where: { id: suc.id }, data: { defaultWarehouseId: a.id } });
      await tx.warehouseSucursal.create({ data: { warehouseId: a.id, sucursalId: suc.id } });
      await tx.warehouse.delete({ where: { id: a.id } });

      const quedaron = await tx.warehouseSucursal.count({ where: { warehouseId: a.id } });
      afirmar(quedaron === 0, `quedaron ${quedaron} enlaces colgando de un almacen borrado`);

      const despues = await tx.sucursal.findUnique({
        where: { id: suc.id },
        select: { defaultWarehouseId: true },
      });
      afirmar(
        despues?.defaultWarehouseId === null,
        `la sucursal quedo apuntando por omision a un almacen que ya no existe (${despues?.defaultWarehouseId})`,
      );

      throw new Error(SE_REVIENTA);
    });
  } catch (e) {
    if (!(e instanceof Error) || e.message !== SE_REVIENTA) throw e;
  }

  // Que la transaccion de verdad se haya deshecho.
  const sobro = await prisma.warehouse.count({ where: { name: nombre } });
  afirmar(sobro === 0, `la prueba dejo ${sobro} almacenes de basura con el nombre ${nombre}`);
  const suelta = await prisma.sucursal.findUnique({
    where: { id: suc.id },
    select: { defaultWarehouseId: true },
  });
  afirmar(
    suelta?.defaultWarehouseId === null || suelta?.defaultWarehouseId === undefined,
    "la sucursal quedo con un almacen por omision que la prueba invento",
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
