import { Decimal } from "decimal.js";
import { prisma } from "../lib/prisma";
import { repartirEntreAnticipos, disponibleDe, saldoAFavor, type Anticipo } from "../lib/payments/anticipos";
import { computeAllSupplierBalances } from "../lib/payments";

let fallos = 0;
function ok(que: string, cond: boolean, extra = "") {
  if (!cond) { fallos++; console.log(`  FALLA: ${que} ${extra}`); } else console.log(`  ok: ${que}`);
}
const ant = (id: string, monto: number, aplicado: number, dia: number): Anticipo => ({
  id, monto: new Decimal(monto), aplicado: new Decimal(aplicado),
  disponible: disponibleDe(new Decimal(monto), new Decimal(aplicado)),
  fecha: new Date(`2026-12-${String(dia).padStart(2, "0")}T00:00:00Z`), nota: null, cuentaLabel: null,
});

async function main() {
  console.log("\n== El reparto, sin tocar la base ==");
  const dos = [ant("b", 300, 0, 20), ant("a", 500, 100, 10)];
  ok("disponible descuenta lo ya repartido", saldoAFavor(dos).eq(700), saldoAFavor(dos).toString());

  const r1 = repartirEntreAnticipos(dos, new Decimal(250));
  ok("cabe en el mas viejo y no toca el otro",
     "repartos" in r1 && r1.repartos.length === 1 && r1.repartos[0].advanceId === "a");

  const r2 = repartirEntreAnticipos(dos, new Decimal(600));
  ok("se parte entre dos, el viejo primero",
     "repartos" in r2 && r2.repartos.length === 2 &&
     r2.repartos[0].advanceId === "a" && r2.repartos[0].monto.eq(400) &&
     r2.repartos[1].advanceId === "b" && r2.repartos[1].monto.eq(200));

  const r3 = repartirEntreAnticipos(dos, new Decimal(700.01));
  ok("un centavo de mas no se reparte", "falta" in r3 && r3.falta.eq(0.01));

  const r4 = repartirEntreAnticipos(dos, new Decimal(700));
  ok("el exacto si cabe", "repartos" in r4);
  ok("un anticipo agotado no entra al reparto",
     "repartos" in repartirEntreAnticipos([ant("x", 100, 100, 1), ant("y", 50, 0, 2)], new Decimal(50)) &&
     (repartirEntreAnticipos([ant("x", 100, 100, 1), ant("y", 50, 0, 2)], new Decimal(50)) as {repartos:{advanceId:string}[]}).repartos[0].advanceId === "y");
  ok("repartir de mas nunca deja disponible negativo", disponibleDe(new Decimal(100), new Decimal(150)).eq(0));
  ok("sin anticipos, nada alcanza", "falta" in repartirEntreAnticipos([], new Decimal(1)));

  console.log("\n== Contra la base, escribiendo y deshaciendo ==");
  const suc = await prisma.sucursal.findFirstOrThrow({
    where: { organization: { name: "THUNDER WINGS JARDINES" } },
    select: { id: true, organizationId: true, name: true },
  });
  const prov = await prisma.supplier.findFirstOrThrow({
    where: { organizationId: suc.organizationId }, select: { id: true, name: true },
  });
  console.log(`  (${suc.name} / ${prov.name})`);

  const antes = (await computeAllSupplierBalances(suc.id)).get(prov.id);
  const pagadoAntes = antes?.totalPaid ?? 0;

  let idAnticipo = "";
  let idAplicacion = "";
  try {
    await prisma.$transaction(async (tx) => {
      const anticipo = await tx.supplierPayment.create({
        data: { organizationId: suc.organizationId, sucursalId: suc.id, supplierId: prov.id,
                amount: "1000.00", paidDate: new Date("2026-12-01T00:00:00Z"), note: "PRUEBA" },
        select: { id: true },
      });
      idAnticipo = anticipo.id;
      const folio = await tx.supplierPayment.create({
        data: { organizationId: suc.organizationId, sucursalId: suc.id, supplierId: prov.id,
                folio: 999999, amount: "400.00", paidDate: new Date("2026-12-05T00:00:00Z"),
                fromAdvanceId: anticipo.id },
        select: { id: true },
      });
      idAplicacion = folio.id;

      const conTodo = await tx.supplierPayment.aggregate({
        where: { sucursalId: suc.id, supplierId: prov.id }, _sum: { amount: true },
      });
      const sinAplicar = await tx.supplierPayment.aggregate({
        where: { sucursalId: suc.id, supplierId: prov.id, fromAdvanceId: null }, _sum: { amount: true },
      });
      const dif = Number(conTodo._sum.amount ?? 0) - Number(sinAplicar._sum.amount ?? 0);
      ok("la aplicacion NO suma al dinero pagado (si no, se pagaria dos veces)", dif === 400, `dif=${dif}`);

      const delFolio = await tx.supplierPayment.aggregate({
        where: { sucursalId: suc.id, supplierId: prov.id, folio: 999999 }, _sum: { amount: true },
      });
      ok("pero el folio SI queda cubierto por esos 400", Number(delFolio._sum.amount) === 400);

      throw new Error("ROLLBACK A PROPOSITO");
    });
  } catch (e) {
    if (!(e instanceof Error) || e.message !== "ROLLBACK A PROPOSITO") throw e;
  }

  // Por id, nunca por nombre: el guion bajo es comodin en SQL y un startsWith("__") casa con todo.
  const sobro = await prisma.supplierPayment.count({ where: { id: { in: [idAnticipo, idAplicacion] } } });
  ok("no quedo nada escrito", sobro === 0, `quedaron ${sobro}`);

  const despues = (await computeAllSupplierBalances(suc.id)).get(prov.id);
  ok("el saldo del proveedor quedo igual que antes", (despues?.totalPaid ?? 0) === pagadoAntes);

  // Un anticipo no puede colgar de otro anticipo: lo impide el CHECK, en su propia transaccion
  // porque en Postgres un comando que truena aborta toda la transaccion.
  let pego = false;
  try {
    await prisma.$transaction(async (tx) => {
      const a = await tx.supplierPayment.create({
        data: { organizationId: suc.organizationId, sucursalId: suc.id, supplierId: prov.id,
                amount: "10.00", paidDate: new Date("2026-12-01T00:00:00Z") }, select: { id: true },
      });
      await tx.supplierPayment.create({
        data: { organizationId: suc.organizationId, sucursalId: suc.id, supplierId: prov.id,
                amount: "5.00", paidDate: new Date("2026-12-02T00:00:00Z"), fromAdvanceId: a.id },
      });
      pego = true;
      throw new Error("ROLLBACK A PROPOSITO");
    });
  } catch (e) {
    if (e instanceof Error && e.message === "ROLLBACK A PROPOSITO") { /* alcanzo a escribir */ }
  }
  ok("la base rechaza una aplicacion que no aterriza en ningun documento", !pego);

  console.log(fallos === 0 ? "\ntodo bien\n" : `\n${fallos} fallas\n`);
  process.exit(fallos === 0 ? 0 : 1);
}
main();
