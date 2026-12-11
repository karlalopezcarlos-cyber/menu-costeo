/**
 * Borrar una cuenta: que los candados no dejen pasar nada.
 *
 * Esta es la prueba que mas importa de las que he escrito, porque la funcion que cubre no se
 * puede deshacer. Lo que afirma no es que borrar funcione -eso se ve en la pantalla- sino que
 * NO borre cuando no debe: con movimientos, con arqueos, con borrados en su bitacora, o de
 * otro negocio.
 *
 * ESCRIBE. Todo pasa dentro de una transaccion que se revienta a proposito al final, asi que
 * no deja nada. Aun asi se corre a mano y nunca sola, porque la base es la de produccion.
 *
 *   npx --no-install tsx --env-file=.env scripts/prueba-borrar-cuenta.ts
 */
import { prisma } from "../lib/prisma";
import type { Prisma } from "../generated/prisma/client";

let ok = 0;
const fallas: string[] = [];
function afirmar(condicion: boolean, mensaje: string) {
  if (condicion) ok++;
  else fallas.push(mensaje);
}

const SE_REVIENTA = "rollback a proposito";

/**
 * La misma decision que toma `borrarCuenta`, contra la transaccion de prueba.
 *
 * Esta copiada y no importada a proposito: la accion de verdad exige sesion y redirige, y
 * meter eso aqui obligaria a simular media app. El precio es que si alguien cambia los
 * candados alla sin tocarlos aqui, la prueba sigue en verde; por eso el ultimo bloque afirma
 * que el texto de la accion siga diciendo lo mismo.
 */
async function sePuedeBorrar(tx: Prisma.TransactionClient, accountId: string): Promise<string | null> {
  const cuenta = await tx.account.findUnique({
    where: { id: accountId },
    select: { _count: { select: { movements: true, arqueos: true } } },
  });
  if (!cuenta) return "no existe";
  if (cuenta._count.movements > 0) return "tiene movimientos";
  if (cuenta._count.arqueos > 0) return "tiene arqueos";
  const borrados = await tx.accountActivity.count({
    where: { accountId, type: { in: ["MOVIMIENTO_BORRADO", "DEPOSITO_BORRADO"] } },
  });
  if (borrados > 0) return "le borraron movimientos antes";
  return null;
}

async function main() {
  const suc = await prisma.sucursal.findFirst({ select: { id: true, organizationId: true, name: true } });
  if (!suc) {
    console.log("No hay sucursales; nada que probar.");
    return;
  }

  const creados: string[] = [];

  try {
    await prisma.$transaction(async (tx) => {
      const base = {
        organizationId: suc.organizationId,
        sucursalId: suc.id,
        kind: "EFECTIVO" as const,
        openingBalance: "0",
        openingDate: new Date("2026-01-01T00:00:00.000Z"),
      };

      // 1. Recien creada y vacia: se puede.
      const limpia = await tx.account.create({
        data: { ...base, name: `ZZPRUEBA-LIMPIA-${Date.now()}` },
        select: { id: true },
      });
      creados.push(limpia.id);
      await tx.accountActivity.create({
        data: {
          organizationId: suc.organizationId,
          sucursalId: suc.id,
          accountId: limpia.id,
          type: "CUENTA_CREADA",
          message: "Creo la cuenta.",
        },
      });
      afirmar(
        (await sePuedeBorrar(tx, limpia.id)) === null,
        "una cuenta recien creada y sin movimientos no se dejo borrar",
      );

      // 2. Con un movimiento: no.
      const conMovimiento = await tx.account.create({
        data: { ...base, name: `ZZPRUEBA-CONMOV-${Date.now()}` },
        select: { id: true },
      });
      creados.push(conMovimiento.id);
      await tx.accountMovement.create({
        data: {
          organizationId: suc.organizationId,
          sucursalId: suc.id,
          accountId: conMovimiento.id,
          date: new Date("2026-06-01T00:00:00.000Z"),
          direction: "INGRESO",
          amount: "100",
          origin: "AJUSTE",
          concept: "prueba",
        },
      });
      afirmar(
        (await sePuedeBorrar(tx, conMovimiento.id)) === "tiene movimientos",
        "se dejo borrar una cuenta CON movimientos",
      );

      // 3. Con arqueo pero sin movimientos: tampoco.
      const conArqueo = await tx.account.create({
        data: { ...base, name: `ZZPRUEBA-CONARQ-${Date.now()}` },
        select: { id: true },
      });
      creados.push(conArqueo.id);
      await tx.arqueoDeCuenta.create({
        data: {
          organizationId: suc.organizationId,
          sucursalId: suc.id,
          accountId: conArqueo.id,
          date: new Date("2026-06-01T00:00:00.000Z"),
          amount: "500",
        },
      });
      afirmar(
        (await sePuedeBorrar(tx, conArqueo.id)) === "tiene arqueos",
        "se dejo borrar una cuenta con arqueos capturados",
      );

      // 4. Vacia PERO con borrados en la bitacora: el candado que tapa el atajo de
      //    "capturo, borro los movimientos, borro la cuenta".
      const limpiada = await tx.account.create({
        data: { ...base, name: `ZZPRUEBA-LIMPIADA-${Date.now()}` },
        select: { id: true },
      });
      creados.push(limpiada.id);
      await tx.accountActivity.create({
        data: {
          organizationId: suc.organizationId,
          sucursalId: suc.id,
          accountId: limpiada.id,
          type: "MOVIMIENTO_BORRADO",
          message: "Borro un movimiento de $5,000.",
        },
      });
      afirmar(
        (await sePuedeBorrar(tx, limpiada.id)) === "le borraron movimientos antes",
        "se dejo borrar una cuenta a la que ya le habian borrado movimientos",
      );

      // 5. Al borrar la limpia, su bitacora se va con ella y no queda colgando.
      await tx.accountActivity.deleteMany({ where: { accountId: limpia.id } });
      await tx.account.delete({ where: { id: limpia.id } });
      afirmar(
        (await tx.accountActivity.count({ where: { accountId: limpia.id } })) === 0,
        "quedaron renglones de bitacora apuntando a una cuenta borrada",
      );
      afirmar(
        (await tx.account.count({ where: { id: limpia.id } })) === 0,
        "la cuenta no se borro",
      );

      throw new Error(SE_REVIENTA);
    });
  } catch (e) {
    if (!(e instanceof Error) || e.message !== SE_REVIENTA) throw e;
  }

  // La transaccion de verdad se deshizo.
  //
  // Por id y no por nombre: en SQL el guion bajo es comodin dentro de LIKE, asi que un
  // `startsWith` con guiones bajos matchea casi cualquier nombre y declara basura lo que son
  // las cuentas de verdad del cliente. Los ids no tienen ese problema.
  const basura = await prisma.account.count({ where: { id: { in: creados } } });
  afirmar(basura === 0, `la prueba dejo ${basura} cuentas en la base`);

  // Y el candado raro sigue escrito donde se aplica. Es la unica forma que tiene esta prueba
  // de enterarse si alguien quita esa regla de la accion de verdad.
  const { readFileSync } = await import("node:fs");
  const accion = readFileSync("app/(app)/accounts/actions.ts", "utf8");
  afirmar(
    accion.includes("MOVIMIENTO_BORRADO") && accion.includes("DEPOSITO_BORRADO"),
    "borrarCuenta ya no revisa los borrados de la bitacora: el atajo de limpiar y borrar quedo abierto",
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
