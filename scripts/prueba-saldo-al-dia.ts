/**
 * El saldo al dia tiene que dar lo mismo que el saldo que ya ensena la app.
 *
 * Es la unica pieza nueva de "poner el saldo real" que puede estar mal en silencio: si mide
 * distinto que la pantalla, la diferencia que calcula el ajuste sale mal y se guarda un
 * movimiento de dinero equivocado. Por eso se compara contra `cargarCuentasConSaldo`, que es
 * la que la gente ve, y no contra una suma hecha aqui.
 *
 * Solo lee.
 */
import { prisma } from "../lib/prisma";
import { cargarCuentasConSaldo, saldoDeCuentaAlDia } from "../lib/cuentas/cuentas";
import { todayDateInputValue } from "../lib/date-inputs";
import { formatMoney } from "../lib/format";

let ok = 0;
const fallas: string[] = [];
function afirmar(condicion: boolean, mensaje: string) {
  if (condicion) ok++;
  else fallas.push(mensaje);
}

async function main() {
  const hoy = new Date(`${todayDateInputValue()}T00:00:00.000Z`);
  const sucursales = await prisma.sucursal.findMany({
    select: { id: true, name: true, organizationId: true },
    take: 6,
  });

  let revisadas = 0;
  for (const s of sucursales) {
    const cuentas = await cargarCuentasConSaldo(s.organizationId, s.id, { incluirArchivadas: true });
    for (const c of cuentas) {
      const alDia = await saldoDeCuentaAlDia(c.id, hoy);

      // La tarjeta de la cuenta suma TODOS los movimientos, incluidos los que alguien fecho
      // adelante. El saldo al dia no, y hace bien: un pago programado para fin de mes no es
      // dinero que ya salio. Lo que tiene que cuadrar es la igualdad con esa diferencia
      // adentro; si no cuadrara, una de las dos sumas estaria mal.
      const futuros = await prisma.accountMovement.groupBy({
        by: ["direction"],
        where: { accountId: c.id, date: { gt: hoy } },
        _sum: { amount: true },
      });
      let neto = 0;
      for (const f of futuros) {
        neto += (f.direction === "INGRESO" ? 1 : -1) * Number(f._sum.amount ?? 0);
      }

      afirmar(
        Math.abs(alDia + neto - c.saldo) < 0.005,
        `${s.name} / ${c.nombre}: la pantalla dice ${c.saldo}, el saldo de hoy ${alDia} y lo fechado adelante ${neto}`,
      );
      if (neto !== 0) {
        console.log(`   ${c.nombre}: ${formatMoney(Math.abs(neto))} fechados adelante, fuera del saldo de hoy`);
      }
      revisadas++;
    }
  }
  console.log(`${revisadas} cuentas comparadas contra lo que ensena la app.`);

  // Un corte viejo no puede incluir lo que paso despues.
  const conMovimientos = await prisma.accountMovement.findFirst({
    orderBy: { date: "desc" },
    select: { accountId: true, date: true, amount: true, direction: true },
  });
  if (conMovimientos) {
    const antes = new Date(conMovimientos.date);
    antes.setUTCDate(antes.getUTCDate() - 1);
    const [hastaEseDia, hastaElAnterior] = await Promise.all([
      saldoDeCuentaAlDia(conMovimientos.accountId, conMovimientos.date),
      saldoDeCuentaAlDia(conMovimientos.accountId, antes),
    ]);
    const delta = Math.round((hastaEseDia - hastaElAnterior) * 100) / 100;
    afirmar(
      Math.abs(delta) >= 0.005,
      `el saldo no se movio al incluir el dia ${conMovimientos.date.toISOString().slice(0, 10)}, que si tiene movimientos`,
    );
    console.log(`cortar un dia antes cambia el saldo en ${delta}: los movimientos posteriores no cuentan.`);
  }

  // Una cuenta sin un solo movimiento tiene que dar exactamente su saldo inicial, cualquiera
  // que sea la fecha. (Con movimientos no aplica: los hay fechados antes de que la cuenta se
  // diera de alta, que es raro pero es dato real y el calculo tiene que respetarlo.)
  const vacia = await prisma.account.findFirst({
    where: { movements: { none: {} } },
    select: { id: true, name: true, openingBalance: true },
  });
  if (vacia) {
    const saldo = await saldoDeCuentaAlDia(vacia.id, hoy);
    const inicial = Math.round(Number(vacia.openingBalance) * 100) / 100;
    afirmar(
      Math.abs(saldo - inicial) < 0.005,
      `${vacia.name}: sin movimientos el saldo deberia ser el inicial (${inicial}) y da ${saldo}`,
    );
  }

  console.log(`\n${ok + fallas.length} comprobaciones, ${fallas.length} fallas.`);
  for (const f of fallas.slice(0, 10)) console.log(`  FALLA ${f}`);
  if (fallas.length) process.exitCode = 1;
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
