/**
 * Existencias: que el catalogo completo agregue ceros y NADA mas.
 *
 * El riesgo de haber tocado `computeInventarioAlCorte` no es que la pantalla nueva falle
 * -eso se ve-, es que el modo nuevo mueva en silencio un numero del Kardex o de Rotacion,
 * que usan el mismo motor. Por eso lo que se afirma aqui es una igualdad: articulo por
 * articulo, el saldo, el costo y el valor tienen que ser identicos con la bandera y sin ella.
 */
import { prisma } from "../lib/prisma";
import { computeInventarioAlCorte } from "../lib/kardex";
import { todayDateInputValue } from "../lib/date-inputs";

let ok = 0;
const fallas: string[] = [];
function afirmar(condicion: boolean, mensaje: string) {
  if (condicion) ok++;
  else fallas.push(mensaje);
}

const clave = (r: { articuloTipo: string; articuloId: string }) => `${r.articuloTipo}:${r.articuloId}`;

async function main() {
  const hoy = todayDateInputValue();
  const sucursales = await prisma.sucursal.findMany({
    select: { id: true, name: true, organizationId: true },
    take: 4,
  });

  for (const s of sucursales) {
    const [normal, completo] = await Promise.all([
      computeInventarioAlCorte(s.organizationId, s.id, hoy),
      computeInventarioAlCorte(s.organizationId, s.id, hoy, { catalogoCompleto: true }),
    ]);

    const porClave = new Map(completo.rows.map((r) => [clave(r), r]));

    afirmar(
      porClave.size === completo.rows.length,
      `${s.name}: el catalogo completo repite articulos (${completo.rows.length} filas, ${porClave.size} distintos)`,
    );

    // Lo que ya salia tiene que salir igual. Esta es la afirmacion que importa.
    let faltantes = 0;
    let movidos = 0;
    for (const r of normal.rows) {
      const c = porClave.get(clave(r));
      if (!c) {
        faltantes++;
        continue;
      }
      if (c.saldo !== r.saldo || c.valor !== r.valor || c.unitCost !== r.unitCost) {
        movidos++;
        if (movidos <= 2) {
          fallas.push(
            `${s.name}: ${r.articuloNombre} cambio con la bandera: saldo ${r.saldo}->${c.saldo}, valor ${r.valor}->${c.valor}`,
          );
        }
      }
    }
    afirmar(faltantes === 0, `${s.name}: ${faltantes} articulos del corte normal desaparecieron del completo`);
    afirmar(movidos === 0, `${s.name}: ${movidos} articulos cambiaron de numero al pedir el catalogo completo`);

    // Lo que se agrega tiene que ser cero. Si algo entra con saldo, el filtro de antes
    // estaba escondiendo existencia real y eso seria un defecto viejo, no una mejora.
    const soloEnCompleto = completo.rows.filter((r) => !normal.rows.some((n) => clave(n) === clave(r)));
    const conSaldo = soloEnCompleto.filter((r) => r.saldo !== 0 || r.valor !== 0);
    afirmar(
      conSaldo.length === 0,
      `${s.name}: ${conSaldo.length} articulos nuevos traen saldo (ej. ${conSaldo[0]?.articuloNombre} = ${conSaldo[0]?.saldo})`,
    );

    afirmar(
      Math.abs(completo.totalValor - normal.totalValor) < 0.005,
      `${s.name}: el valor total cambio ${normal.totalValor} -> ${completo.totalValor}`,
    );
    afirmar(
      completo.basisLabel === normal.basisLabel && completo.sinConteo === normal.sinConteo,
      `${s.name}: la base del calculo cambio con la bandera`,
    );
    afirmar(
      completo.rows.length >= normal.rows.length,
      `${s.name}: el catalogo completo trae MENOS articulos (${completo.rows.length} < ${normal.rows.length})`,
    );

    // Ningun gasto ni categoria que no se cuenta puede colarse entre los ceros.
    const ids = soloEnCompleto.filter((r) => r.articuloTipo === "producto").map((r) => r.articuloId);
    if (ids.length) {
      const colados = await prisma.product.count({
        where: { id: { in: ids }, category: { OR: [{ isInventoriable: false }, { isExpense: true }] } },
      });
      afirmar(colados === 0, `${s.name}: ${colados} gastos o no-inventariables entraron a la lista`);
    }

    console.log(
      `${s.name}: ${normal.rows.length} con movimiento + ${soloEnCompleto.length} en cero = ${completo.rows.length}`,
    );
  }

  // La fecha de corte manda: un corte viejo no puede anclarse en un conteo posterior.
  const conConteo = await prisma.inventoryCount.findFirst({
    orderBy: { date: "desc" },
    select: { sucursalId: true, date: true, sucursal: { select: { organizationId: true, name: true } } },
  });
  if (conConteo) {
    const antes = new Date(conConteo.date);
    antes.setUTCDate(antes.getUTCDate() - 1);
    const viejo = antes.toISOString().slice(0, 10);
    const corte = await computeInventarioAlCorte(
      conConteo.sucursal.organizationId,
      conConteo.sucursalId,
      viejo,
      { catalogoCompleto: true },
    );
    const fecha = conConteo.date.toISOString().slice(0, 10);
    afirmar(
      !corte.basisLabel.includes(fecha.split("-").reverse().join("/")),
      `un corte al ${viejo} se anclo en el conteo posterior del ${fecha}`,
    );
    console.log(`corte al ${viejo} (conteo posterior el ${fecha}): ${corte.basisLabel}`);
  }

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
