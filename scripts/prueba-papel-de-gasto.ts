/**
 * El papel que se abre tiene que ser el renglon en el que se hizo clic.
 *
 * La lista Por factura junta los gastos por proveedor + folio + fecha, y la pantalla de edicion
 * vuelve a armar ese grupo a partir de UNO de sus gastos. Son dos piezas de codigo distintas
 * haciendo la misma agrupacion, asi que lo unico que importa comprobar es que no se separen:
 * si la lista dice "4 conceptos por $9,612" y al abrirla salen otros, se corrige lo que no era.
 *
 * Solo lectura: no escribe nada. Corre contra la base que diga DATABASE_URL.
 *
 *   npx --no-install tsx --env-file=.env scripts/prueba-papel-de-gasto.ts
 */
import { prisma } from "../lib/prisma";
import { loadExpenseInvoices } from "../lib/gastos/facturas";
import { cargarPapelDeGasto } from "../lib/gastos/papel";

let fallas = 0;
let revisados = 0;

function ok(condicion: boolean, mensaje: string) {
  if (condicion) return;
  fallas += 1;
  console.log(`  FALLA  ${mensaje}`);
}

const SIN_FILTROS = { search: "", dateFrom: "", dateTo: "", supplier: "" };

async function main() {
  const sucursales = await prisma.sucursal.findMany({
    where: { expenses: { some: {} } },
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  });
  if (sucursales.length === 0) throw new Error("No hay gastos capturados en ninguna sucursal.");

  for (const sucursal of sucursales) {
    const { rows } = await loadExpenseInvoices(sucursal.id, SIN_FILTROS);
    let bloqueados = 0;

    for (const row of rows) {
      // Se entra por el primer concepto, que es justo lo que hace el enlace de la tabla.
      const papel = await cargarPapelDeGasto(sucursal.id, row.expenseIds[0]);
      revisados += 1;

      if (!papel) {
        ok(false, `${sucursal.name}: el papel "${row.label}" no se pudo abrir.`);
        continue;
      }

      ok(
        [...papel.conceptos.map((c) => c.id)].sort().join(",") === [...row.expenseIds].sort().join(","),
        `${sucursal.name} / ${row.label}: la lista trae ${row.expenseIds.length} conceptos y el papel ${papel.conceptos.length}.`,
      );
      ok(
        papel.label === row.label,
        `${sucursal.name}: la lista lo llama "${row.label}" y el papel "${papel.label}".`,
      );
      ok(
        papel.supplierName === row.supplierName,
        `${sucursal.name} / ${row.label}: proveedor "${papel.supplierName}" contra "${row.supplierName}".`,
      );
      ok(
        papel.sinFolio === row.sinFolio,
        `${sucursal.name} / ${row.label}: no coinciden en si trae folio.`,
      );
      ok(
        Math.abs(papel.desglose.total - row.desglose.total) < 0.01,
        `${sucursal.name} / ${row.label}: a pagar ${papel.desglose.total} contra ${row.desglose.total}.`,
      );
      ok(
        Math.abs(papel.desglose.subtotal - row.desglose.subtotal) < 0.01,
        `${sucursal.name} / ${row.label}: monto ${papel.desglose.subtotal} contra ${row.desglose.subtotal}.`,
      );

      // Se entre por donde se entre se tiene que armar el mismo papel: si no, dos conceptos de
      // la misma factura abrian pantallas distintas.
      if (papel.conceptos.length > 1) {
        const porElUltimo = await cargarPapelDeGasto(
          sucursal.id,
          papel.conceptos[papel.conceptos.length - 1].id,
        );
        ok(
          porElUltimo !== null &&
            porElUltimo.conceptos.map((c) => c.id).sort().join(",") ===
              papel.conceptos.map((c) => c.id).sort().join(","),
          `${sucursal.name} / ${row.label}: se arma distinto segun por cual concepto se entre.`,
        );
      }

      if (papel.bloqueo) bloqueados += 1;

      // El bloqueo no puede ser un capricho: si dice que no se puede editar, tiene que haber un
      // motivo verdadero detras.
      const abonado = papel.conceptos.reduce((s, c) => s + c.abonado, 0);
      const hayMotivo =
        papel.conceptos.some((c) => c.esComisionDeDeposito || c.pago?.conciliado) || abonado > 0;
      ok(
        papel.bloqueo === null ? !hayMotivo : hayMotivo,
        `${sucursal.name} / ${row.label}: el bloqueo no cuadra con lo que tiene (bloqueo=${
          papel.bloqueo !== null
        }, motivo=${hayMotivo}).`,
      );
    }

    console.log(
      `  ok   ${sucursal.name}: ${rows.length} papeles, ${bloqueados} que no se pueden editar`,
    );
  }

  ok(revisados > 0, "no se reviso ni un papel de verdad");
  console.log(`\n${fallas === 0 ? "todo bien" : `${fallas} fallas`} (${revisados} papeles)`);
  if (fallas > 0) process.exitCode = 1;
}

main().finally(() => prisma.$disconnect());
