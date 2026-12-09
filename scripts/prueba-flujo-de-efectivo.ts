import { prisma } from "../lib/prisma";
import { cargarCuentasConSaldo } from "../lib/cuentas/cuentas";
import { computeFlujoDeEfectivo, cuentasParaElFlujo } from "../lib/flujo-de-efectivo";

/**
 * Prueba del estado de flujo de efectivo contra datos de verdad.
 *
 * Solo lee. Recorre las sucursales que tienen cuentas y comprueba las cuatro cosas de las que
 * depende que el reporte sirva para algo:
 *
 *   1. SALDO FINAL = SALDO INICIAL + INGRESOS - EGRESOS, por cuenta y en el consolidado.
 *   2. Ese saldo final es EL MISMO numero que muestra la pantalla de Cuentas. Un flujo que no
 *      cuadra con el saldo de la cuenta no se discute: se tira.
 *   3. Ni un peso perdido: la suma de todos los renglones es la suma de los movimientos del
 *      periodo. Un movimiento que no cae en ninguna categoria es el error que nadie notaria.
 *   4. Los traspasos entre dos cuentas de la seleccion se cancelan en el consolidado: es el
 *      mismo dinero cambiando de bolsillo, no un ingreso.
 *
 * Se corre con:
 *   npx --no-install tsx --env-file=.env scripts/prueba-flujo-de-efectivo.ts
 */

const CENTAVO = 0.011;
let fallas = 0;
let revisiones = 0;

function checa(condicion: boolean, mensaje: string): void {
  revisiones++;
  if (!condicion) {
    fallas++;
    console.log(`  FALLA  ${mensaje}`);
  }
}

function casiIgual(a: number, b: number, mensaje: string): void {
  checa(Math.abs(a - b) < CENTAVO, `${mensaje} (${a.toFixed(2)} vs ${b.toFixed(2)})`);
}

async function main() {
  const sucursales = await prisma.sucursal.findMany({
    where: { cuentas: { some: {} } },
    select: { id: true, name: true, organizationId: true },
    orderBy: { name: "asc" },
  });

  // Tambien las sucursales que solo ven cuentas de la empresa (sucursalId null) y por eso no
  // salen en la consulta de arriba: ahi tambien tiene que cuadrar.
  const conCuentasDeEmpresa = await prisma.sucursal.findMany({
    where: {
      organization: { cuentas: { some: { sucursalId: null } } },
      id: { notIn: sucursales.map((s) => s.id) },
    },
    select: { id: true, name: true, organizationId: true },
    take: 5,
  });

  const aRevisar = [...sucursales, ...conCuentasDeEmpresa];
  if (aRevisar.length === 0) {
    console.log("No hay ninguna sucursal con cuentas: no hay nada que comprobar.");
    return;
  }

  // Un periodo largo a proposito: tiene que abarcar todo lo capturado, para que el saldo final
  // del reporte y el saldo de la cuenta sean forzosamente el mismo numero.
  const desde = "2000-01-01";
  const hasta = new Date().toISOString().slice(0, 10);

  for (const sucursal of aRevisar) {
    const disponibles = await cuentasParaElFlujo(sucursal.organizationId, sucursal.id);
    if (disponibles.length === 0) continue;

    const ids = disponibles.map((c) => c.id);
    const [flujo, saldos] = await Promise.all([
      computeFlujoDeEfectivo(sucursal.organizationId, sucursal.id, desde, hasta, ids),
      cargarCuentasConSaldo(sucursal.organizationId, sucursal.id, { incluirArchivadas: true }),
    ]);

    console.log(
      `\n${sucursal.name}: ${flujo.cuentas.length} cuentas, saldo final ${flujo.saldoFinal.total.toFixed(2)}`,
    );

    // 1. La identidad, cuenta por cuenta y en el consolidado.
    for (const c of flujo.cuentas) {
      casiIgual(
        flujo.saldoFinal.porCuenta[c.id],
        flujo.saldoInicial.porCuenta[c.id] +
          flujo.totalIngresos.porCuenta[c.id] -
          flujo.totalEgresos.porCuenta[c.id],
        `${sucursal.name} / ${c.etiqueta}: el saldo final no es inicial + ingresos - egresos`,
      );
    }
    casiIgual(
      flujo.saldoFinal.total,
      flujo.saldoInicial.total + flujo.totalIngresos.total - flujo.totalEgresos.total,
      `${sucursal.name}: el consolidado no cuadra`,
    );

    // 2. Contra el saldo que muestra la pantalla de Cuentas.
    const porId = new Map(saldos.map((s) => [s.id, s]));
    for (const c of flujo.cuentas) {
      const cuenta = porId.get(c.id);
      if (!cuenta) {
        checa(false, `${sucursal.name} / ${c.etiqueta}: la cuenta no aparece en Cuentas`);
        continue;
      }
      casiIgual(
        flujo.saldoFinal.porCuenta[c.id],
        cuenta.saldo,
        `${sucursal.name} / ${c.etiqueta}: el flujo dice un saldo y Cuentas dice otro`,
      );
    }

    // 3. Ni un peso perdido ni contado dos veces.
    const movimientos = await prisma.accountMovement.groupBy({
      by: ["direction"],
      where: { accountId: { in: ids } },
      _sum: { amount: true },
    });
    const entradas = Number(
      movimientos.find((m) => m.direction === "INGRESO")?._sum.amount ?? 0,
    );
    const salidas = Number(movimientos.find((m) => m.direction === "EGRESO")?._sum.amount ?? 0);
    casiIgual(
      flujo.totalIngresos.total,
      entradas,
      `${sucursal.name}: los ingresos del reporte no son todos los movimientos de entrada`,
    );
    casiIgual(
      flujo.totalEgresos.total,
      salidas,
      `${sucursal.name}: los egresos del reporte no son todos los movimientos de salida`,
    );

    // 4. Los traspasos se cancelan. Solo vale cuando las dos patas estan en la seleccion, que
    //    es el caso aqui porque se piden TODAS las cuentas visibles de la sucursal.
    casiIgual(
      flujo.traspasosRecibidos.total.total,
      flujo.traspasosEnviados.total.total,
      `${sucursal.name}: los traspasos no se cancelan en el consolidado`,
    );

    // El flujo neto no se arrastra traspasos: si lo hiciera, una cuenta pareceria rentable solo
    // porque le pasan dinero de la otra.
    casiIgual(
      flujo.flujoNeto.total,
      flujo.totalIngresos.total -
        flujo.traspasosRecibidos.total.total -
        (flujo.totalEgresos.total - flujo.traspasosEnviados.total.total),
      `${sucursal.name}: el flujo neto trae traspasos adentro`,
    );
  }

  // Una cuenta de otra sucursal no se puede leer aunque se escriba su id en la URL. Es la
  // comprobacion que de verdad importa: los ids del reporte vienen de la barra de direcciones.
  const conDueno = await prisma.account.findMany({
    where: { sucursalId: { not: null } },
    select: { id: true, sucursalId: true, organizationId: true },
  });
  const hermanas = await prisma.sucursal.findMany({
    where: { organizationId: { in: [...new Set(conDueno.map((c) => c.organizationId))] } },
    select: { id: true, organizationId: true },
  });
  let probado = false;
  for (const cuenta of conDueno) {
    const vecina = hermanas.find(
      (s) => s.organizationId === cuenta.organizationId && s.id !== cuenta.sucursalId,
    );
    if (!vecina) continue;
    const colado = await computeFlujoDeEfectivo(
      vecina.organizationId,
      vecina.id,
      desde,
      hasta,
      [cuenta.id],
    );
    checa(
      colado.cuentas.length === 0 && colado.saldoFinal.total === 0,
      "Se colo una cuenta de otra sucursal pidiendola por id en la URL",
    );
    probado = true;
    break;
  }
  if (!probado) {
    console.log("\n(Sin dos sucursales en un mismo negocio: no se pudo probar el filtro de acceso.)");
  }

  console.log(`\n${revisiones} comprobaciones, ${fallas} fallas.`);
  if (fallas > 0) process.exitCode = 1;
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
