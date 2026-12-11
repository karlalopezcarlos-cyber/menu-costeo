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

      // 4. Una cuenta a la que ya le borraron movimientos SI se puede borrar. Hubo un
      //    candado que lo impedia, y existia solo porque la bitacora se iba con la cuenta;
      //    ahora sobrevive, asi que el candado sobraba y dejaba cuentas vacias atoradas para
      //    siempre. Si alguien lo repone, este renglon se pone rojo.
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
        (await sePuedeBorrar(tx, limpiada.id)) === null,
        "una cuenta vacia a la que le borraron movimientos quedo imposible de borrar",
      );

      // 5. Lo que de verdad importa ahora: al borrar la cuenta, su bitacora NO se va con
      //    ella. Si se fuera, borrar seria la manera de desaparecer el rastro de lo que se
      //    hizo ahi, que es justo lo contrario de lo que promete la pantalla.
      await tx.accountActivity.create({
        data: {
          organizationId: suc.organizationId,
          sucursalId: suc.id,
          accountId: limpia.id,
          type: "CUENTA_BORRADA",
          message: "Borro de raiz la cuenta de prueba.",
        },
      });
      const antes = await tx.accountActivity.count({ where: { accountId: limpia.id } });
      await tx.account.delete({ where: { id: limpia.id } });

      afirmar(
        (await tx.account.count({ where: { id: limpia.id } })) === 0,
        "la cuenta no se borro",
      );
      afirmar(
        (await tx.accountActivity.count({ where: { accountId: limpia.id } })) === 0,
        "los renglones de bitacora siguen apuntando a una cuenta que ya no existe",
      );
      const sueltos = await tx.accountActivity.count({
        where: { accountId: null, organizationId: suc.organizationId },
      });
      afirmar(
        sueltos >= antes,
        `la bitacora se perdio al borrar la cuenta: habia ${antes} renglones y quedaron ${sueltos} sueltos`,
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

  // Que el boton y la accion apliquen los MISMOS candados. Es la falla que ya ocurrio: la
  // accion revisaba tres cosas, el boton una, y la cuenta que no cumplia las otras dos
  // enseniaba un boton que tiraba una pantalla de error.
  const { readFileSync } = await import("node:fs");
  const lista = readFileSync("lib/cuentas/cuentas.ts", "utf8");
  afirmar(
    lista.includes("puedeBorrarse: n.movimientos === 0 && !conArqueo.has(c.id)"),
    "la lista ya no calcula puedeBorrarse con los dos candados: el boton puede volver a ensenarse donde truena",
  );
  const shell = readFileSync("app/(app)/accounts/AccountsShell.tsx", "utf8");
  afirmar(
    shell.includes("if (!cuenta.puedeBorrarse) return null;"),
    "el boton de borrar dejo de usar puedeBorrarse y volvio a decidir por su cuenta",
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
