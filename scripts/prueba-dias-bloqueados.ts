/**
 * El aviso de los dias que el Soft tenia y no entraron.
 *
 * La mitad pura no toca la base; la de abajo escribe dentro de una transaccion que se revienta a
 * proposito y no deja nada. Se corre a mano:
 *
 *   npx --no-install tsx --env-file=.env scripts/prueba-dias-bloqueados.ts
 *
 * Lo que de verdad se esta comprobando es que el aviso no grite de mas. Un aviso que sale
 * siempre se vuelve parte del fondo de la pantalla y deja de avisar; por eso la mayoria de las
 * afirmaciones de aqui son de dias que NO deben aparecer.
 */
import { prisma } from "../lib/prisma";
import { cualesNoSeBajaron, diasQueNoSeBajaron } from "../lib/analytics/bloqueados";
import { ventanaDeDias } from "../lib/analytics/consolidar";

let ok = 0;
const fallas: string[] = [];
function afirmar(condicion: boolean, mensaje: string) {
  if (condicion) ok++;
  else fallas.push(mensaje);
}

const SE_REVIENTA = "rollback a proposito";
async function sinDejarRastro<T>(fn: (tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0]) => Promise<T>) {
  try {
    await prisma.$transaction(async (tx) => {
      await fn(tx);
      throw new Error(SE_REVIENTA);
    }, { timeout: 180_000, maxWait: 20_000 });
  } catch (e) {
    if (!(e instanceof Error) || e.message !== SE_REVIENTA) throw e;
  }
}

const DIAS = ["2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27"];
const conVentas = (p: number, i: number) => ({ platillos: p, importe: i });

function loPuro() {
  // Un dia que entro por el Soft dejo su descarga PROCESADA: ese es el camino normal y no avisa.
  let r = cualesNoSeBajaron(
    DIAS,
    new Map([["2026-12-26", conVentas(40, 9000)]]),
    new Map([["2026-12-26", { procesada: true, renglones: 40, total: 9000, firme: true }]]),
    null,
  );
  afirmar(r.length === 0, "un dia cargado desde el Soft no deberia avisar");

  // Ventas sin descarga procesada: entraron por otro lado y le tapan la puerta al dia real.
  r = cualesNoSeBajaron(
    DIAS,
    new Map([["2026-12-26", conVentas(490, 63771)]]),
    new Map(),
    null,
  );
  afirmar(r.length === 1 && r[0].fecha === "2026-12-26", "un dia capturado por fuera deberia avisar");
  afirmar(r[0]?.platillos === 490 && r[0]?.importe === 63771, "deberia decir lo que Fondo tiene");
  afirmar(r[0]?.enElSoft === null, "sin descarga, enElSoft deberia ser nulo");

  // El caso de VILLASUR: la descarga existe pero se quedo provisional y vacia.
  r = cualesNoSeBajaron(
    DIAS,
    new Map([["2026-12-26", conVentas(490, 63771)]]),
    new Map([["2026-12-26", { procesada: false, renglones: 0, total: 0, firme: false }]]),
    null,
  );
  afirmar(r.length === 1, "una descarga provisional y vacia no cuenta como bajada");
  afirmar(r[0]?.enElSoft?.renglones === 0 && r[0]?.enElSoft?.firme === false, "deberia pasar lo que se sabe del Soft");

  // Bajado y firme pero nunca convertido en ventas, con ventas de otro lado encima: avisa, y de
  // paso ensena la diferencia, que es el dato que delata el archivo equivocado.
  r = cualesNoSeBajaron(
    DIAS,
    new Map([["2026-12-26", conVentas(490, 63771)]]),
    new Map([["2026-12-26", { procesada: false, renglones: 71, total: 10671, firme: true }]]),
    null,
  );
  afirmar(r[0]?.enElSoft?.total === 10671, "deberia poder cotejarse contra lo que dice el Soft");

  // Un dia sin ventas no es un dia bloqueado: es un dia que al consolidador todavia le toca.
  r = cualesNoSeBajaron(DIAS, new Map(), new Map(), null);
  afirmar(r.length === 0, "un dia vacio no deberia avisar");

  // Antes de que existiera la conexion nadie esperaba que el Soft trajera nada.
  r = cualesNoSeBajaron(
    DIAS,
    new Map([["2026-12-24", conVentas(10, 500)], ["2026-12-27", conVentas(10, 500)]]),
    new Map(),
    "2026-12-26",
  );
  afirmar(r.length === 1 && r[0].fecha === "2026-12-27", "no deberia avisar de antes de la conexion");

  // Se respeta el orden de los dias, para que la lista se lea de vieja a nueva.
  r = cualesNoSeBajaron(
    DIAS,
    new Map([["2026-12-27", conVentas(1, 1)], ["2026-12-25", conVentas(1, 1)]]),
    new Map(),
    null,
  );
  afirmar(r.map((d) => d.fecha).join(",") === "2026-12-25,2026-12-27", "deberian salir en orden");

  // La ventana es la misma que mira el consolidador: hoy nunca entra.
  const v = ventanaDeDias("2026-12-31");
  afirmar(!v.includes("2026-12-31"), "hoy no deberia estar en la ventana");
  afirmar(v[v.length - 1] === "2026-12-30", "el ultimo de la ventana deberia ser ayer");

  console.log(`Lo puro: ${ok} afirmaciones pasaron.`);
}

async function contraLaBase() {
  const empresa = await prisma.analyticsEmpresa.findFirst({
    select: {
      sucursalId: true,
      sucursal: { select: { name: true } },
      conexion: { select: { activa: true } },
    },
  });
  if (!empresa) {
    console.log("\nNingun negocio tiene conexion con Analytics; me salto la parte de la base.");
    return;
  }
  console.log(`\nProbando en ${empresa.sucursal.name}`);

  // Una sucursal sin conexion con Analytics nunca avisa: no hay Soft del que bajar nada.
  const sinConexion = await prisma.sucursal.findFirst({
    where: { empresaEnAnalytics: null },
    select: { id: true, name: true },
  });
  if (sinConexion) {
    const r = await diasQueNoSeBajaron(sinConexion.id, "2026-12-31");
    afirmar(r.length === 0, `${sinConexion.name} no tiene Analytics y no deberia avisar nada`);
  }

  // Y la de verdad: con ventas puestas a mano encima de un dia de la ventana, avisa; en cuanto
  // esas ventas se van, se calla.
  await sinDejarRastro(async (tx) => {
    const ayer = ventanaDeDias("2026-12-31").slice(-1)[0];
    const fecha = new Date(`${ayer}T00:00:00.000Z`);

    await tx.dailySale.deleteMany({ where: { sucursalId: empresa.sucursalId, date: fecha } });
    const vacio = await diasQueNoSeBajaron(empresa.sucursalId, "2026-12-31", tx);
    afirmar(!vacio.some((d) => d.fecha === ayer), "sin ventas, ese dia no deberia avisar");

    const receta = await tx.recipe.findFirst({
      where: { sucursalId: empresa.sucursalId },
      select: { id: true, organizationId: true },
    });
    if (!receta) return;

    await tx.dailySale.create({
      data: {
        organizationId: receta.organizationId,
        sucursalId: empresa.sucursalId,
        recipeId: receta.id,
        date: fecha,
        quantitySold: "3",
        unitPrice: "100",
        source: "manual",
      },
    });
    // Se borra cualquier descarga de ese dia: lo que se prueba es "hay ventas y no vinieron del
    // Soft", y una descarga PROCESADA heredada del dia real taparia justo eso.
    await tx.analyticsDescarga.deleteMany({ where: { sucursalId: empresa.sucursalId, fecha } });

    const despues = await diasQueNoSeBajaron(empresa.sucursalId, "2026-12-31", tx);
    const mio = despues.find((d) => d.fecha === ayer);
    afirmar(mio !== undefined, "con ventas capturadas a mano, ese dia deberia avisar");
    afirmar(mio?.platillos === 1 && mio?.importe === 300, "deberia contar 1 platillo por $300");
    afirmar(mio?.enElSoft === null, "sin descarga, deberia decir que del Soft no hay nada");
  });

  // Que el rollback no haya dejado nada.
  const ayer = ventanaDeDias("2026-12-31").slice(-1)[0];
  const quedo = await prisma.dailySale.count({
    where: {
      sucursalId: empresa.sucursalId,
      date: new Date(`${ayer}T00:00:00.000Z`),
      unitPrice: "100",
      quantitySold: "3",
      source: "manual",
    },
  });
  afirmar(quedo === 0, "el rollback deberia haberse llevado la venta de prueba");
}

async function main() {
  loPuro();
  await contraLaBase();
  console.log(`\n${ok} afirmaciones pasaron.`);
  if (fallas.length > 0) {
    console.log("\nFALLAS:");
    for (const f of fallas) console.log("  -", f);
    process.exitCode = 1;
  } else {
    console.log("Todo bien.");
  }
}

main().finally(() => prisma.$disconnect());
