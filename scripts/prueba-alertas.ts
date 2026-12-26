/**
 * El centro de alertas no puede decir nada que la tabla de rotacion no diga.
 *
 * Esa es la unica regla que importa aqui: la alerta es un recorte de Rotacion y cobertura, no
 * un calculo nuevo. Si la tarjeta dijera una cobertura y la tabla otra, dejarian de creerle a
 * las dos. Asi que esto recalcula la rotacion por su cuenta y comprueba, articulo por
 * articulo, que cada alerta corresponde a un renglon que de verdad esta fuera de rango.
 *
 * Solo lectura: no escribe nada.
 *
 *   npx --no-install tsx --env-file=.env scripts/prueba-alertas.ts
 */
import { prisma } from "../lib/prisma";
import { computeRotacionYCobertura } from "../lib/rotacion";
import { calcularAlertas, CORTES } from "../lib/alertas/calcular";
import { clavesVisibles, POR_GRUPO } from "../lib/alertas/tipos";
import { DIAS_PARA_COMPRAR } from "../lib/alertas/calcular";
import { CORTES_PRECIO } from "../lib/alertas/precios";
import { CORTES_MARGEN } from "../lib/alertas/margenes";

let fallas = 0;
let tarjetas = 0;

const conteoPorSucursal: {
  id: string;
  name: string;
  organizationId: string;
  tarjetas: number;
}[] = [];

function ok(condicion: boolean, mensaje: string) {
  if (condicion) return;
  fallas += 1;
  console.log(`  FALLA  ${mensaje}`);
}

function haceDias(n: number): string {
  const hoy = new Date();
  return new Date(Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth(), hoy.getUTCDate() - n + 1))
    .toISOString()
    .slice(0, 10);
}

/**
 * Las alertas de precio se comprueban contra las compras, no contra el modulo que las armo.
 *
 * Se vuelven a pedir las compras del producto y se exige que los dos precios de la tarjeta
 * sean los dos ultimos capturados de verdad, en ese orden. Es la unica forma de que la prueba
 * valga algo: comparar el resultado contra si mismo siempre pasa.
 */
async function revisarPrecios(
  s: { id: string; name: string },
  alertas: { articuloNombre: string; detalle: string; nota: string | null; dinero: number }[],
) {
  for (const a of alertas) {
    const compras = await prisma.purchase.findMany({
      where: { sucursalId: s.id, product: { name: a.articuloNombre } },
      orderBy: [{ purchaseDate: "desc" }, { createdAt: "desc" }],
      select: { purchaseDate: true, computedUnitCost: true },
      take: 50,
    });
    const nueva = compras[0];
    const anterior = compras.find(
      (c) => nueva && c.purchaseDate.getTime() < nueva.purchaseDate.getTime(),
    );
    if (!nueva || !anterior) {
      ok(false, `${s.name}: "${a.articuloNombre}" tiene alerta de precio sin dos compras que comparar`);
      continue;
    }
    const costoNuevo = Number(nueva.computedUnitCost);
    const costoViejo = Number(anterior.computedUnitCost);
    ok(
      costoNuevo > costoViejo,
      `${s.name}: "${a.articuloNombre}" aparece como subida y la ultima compra no es mas cara`,
    );
    const subidaPct = ((costoNuevo - costoViejo) / costoViejo) * 100;
    ok(
      subidaPct >= CORTES_PRECIO.subidaMinima,
      `${s.name}: "${a.articuloNombre}" no llega a la subida minima (${subidaPct.toFixed(1)}%)`,
    );
    // Los dos precios de la tarjeta tienen que ser esos dos y no otros.
    for (const monto of [costoViejo, costoNuevo]) {
      const escrito = monto.toLocaleString("es-MX", {
        style: "currency",
        currency: "MXN",
        maximumFractionDigits: 2,
      });
      ok(
        a.detalle.includes(escrito),
        `${s.name}: la tarjeta de "${a.articuloNombre}" no dice el precio real ${escrito}`,
      );
    }
    // Y la regla de honestidad: donde se duda de la captura no se afirma un monto mensual.
    const dudosa = subidaPct > CORTES_PRECIO.sospechosaArriba;
    ok(
      !(dudosa && (a.nota ?? "").includes("al mes")),
      `${s.name}: "${a.articuloNombre}" duda de la captura y aun asi afirma cuanto cuesta al mes`,
    );
    ok(
      dudosa || (a.nota ?? "").includes("al mes"),
      `${s.name}: "${a.articuloNombre}" no dice cuanto pesa al mes`,
    );
  }
}

/**
 * Las de margen se comprueban contra las ventas: el platillo tuvo que venderse en los DOS
 * meses y pasar el piso de piezas. Sin eso, un platillo nuevo pareceria haber perdido margen.
 */
async function revisarMargenes(
  s: { id: string; name: string },
  alertas: { articuloNombre: string; detalle: string; dinero: number }[],
) {
  const hoy = Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`);
  const dia = 86_400_000;
  const iniReciente = new Date(hoy - 29 * dia);
  const finAnterior = new Date(iniReciente.getTime() - dia);
  const iniAnterior = new Date(finAnterior.getTime() - 29 * dia);

  for (const a of alertas) {
    const [recientes, anteriores] = await Promise.all([
      prisma.dailySale.aggregate({
        where: {
          sucursalId: s.id,
          recipe: { name: a.articuloNombre },
          date: { gte: iniReciente, lte: new Date(hoy) },
        },
        _sum: { quantitySold: true },
      }),
      prisma.dailySale.aggregate({
        where: {
          sucursalId: s.id,
          recipe: { name: a.articuloNombre },
          date: { gte: iniAnterior, lte: finAnterior },
        },
        _sum: { quantitySold: true },
      }),
    ]);
    const piezasHoy = Number(recientes._sum.quantitySold ?? 0);
    const piezasAntes = Number(anteriores._sum.quantitySold ?? 0);
    ok(
      piezasHoy >= CORTES_MARGEN.piezasMinimas,
      `${s.name}: "${a.articuloNombre}" perdio margen con solo ${piezasHoy} piezas vendidas`,
    );
    ok(
      piezasAntes > 0,
      `${s.name}: "${a.articuloNombre}" se compara contra un mes en el que no se vendio`,
    );
    // Un costo imposible no es una perdida de margen, es un costeo roto: esos no entran.
    const pct = Number((a.detalle.match(/→ (\d+)%/) ?? [])[1] ?? "0");
    ok(
      pct > 0 && pct <= CORTES_MARGEN.costoImposibleArriba,
      `${s.name}: "${a.articuloNombre}" pasa con un costo de ${pct}% del precio`,
    );
    ok(a.dinero > 0, `${s.name}: "${a.articuloNombre}" dice perder cero`);
  }
}

async function main() {
  const sucursales = await prisma.sucursal.findMany({
    where: { isActive: true },
    orderBy: { name: "asc" },
    select: { id: true, name: true, organizationId: true },
  });

  const hasta = new Date().toISOString().slice(0, 10);
  const desde = haceDias(30);
  // Comprar se mide con la ultima semana y lo demas con el mes, asi que cada tarjeta se
  // compara contra la ventana que de verdad la produjo. Los dias salen de calcular.ts y no
  // escritos aqui: una copia del numero seria una segunda verdad, y el dia que cambie una
  // esta prueba diria que todo esta bien mientras la pantalla ensenia otra cosa.
  const desdeCompra = haceDias(DIAS_PARA_COMPRAR);

  for (const s of sucursales) {
    const [centro, rotacion, rotacionSemana] = await Promise.all([
      calcularAlertas(s.organizationId, s.id),
      computeRotacionYCobertura(s.organizationId, s.id, desde, hasta),
      computeRotacionYCobertura(s.organizationId, s.id, desdeCompra, hasta),
    ]);
    const porNombre = new Map(rotacion.renglones.map((r) => [r.articuloNombre, r]));
    const porNombreSemana = new Map(rotacionSemana.renglones.map((r) => [r.articuloNombre, r]));

    const [comprar, noComprar, contar, precio, margen] = centro.grupos;
    ok(comprar.tipo === "comprar", `${s.name}: los grupos no vienen en el orden esperado`);
    ok(precio.tipo === "precio" && margen.tipo === "margen", `${s.name}: faltan los grupos nuevos`);

    await revisarPrecios(s, precio.alertas);
    await revisarMargenes(s, margen.alertas);

    for (const grupo of centro.grupos) {
      ok(
        grupo.alertas.length <= POR_GRUPO,
        `${s.name}/${grupo.tipo}: se pintan ${grupo.alertas.length} tarjetas y el tope es ${POR_GRUPO}`,
      );
      ok(
        grupo.alertas.length <= grupo.total,
        `${s.name}/${grupo.tipo}: dice tener ${grupo.total} y pinta ${grupo.alertas.length}`,
      );
      // Van de la mas cara a la mas barata: es todo el criterio de la pantalla.
      for (let i = 1; i < grupo.alertas.length; i++) {
        ok(
          grupo.alertas[i - 1].dinero >= grupo.alertas[i].dinero,
          `${s.name}/${grupo.tipo}: las tarjetas no estan ordenadas por dinero`,
        );
      }
      // La suma del grupo es de TODAS, no solo de las que se ven.
      const sumaVisible = grupo.alertas.reduce((a, x) => a + x.dinero, 0);
      ok(
        grupo.dinero >= sumaVisible - 0.01,
        `${s.name}/${grupo.tipo}: el total ${grupo.dinero} es menor que lo que se ve ${sumaVisible}`,
      );
      tarjetas += grupo.alertas.length;
    }

    ok(
      centro.acciones === centro.grupos.reduce((a, g) => a + g.alertas.length, 0),
      `${s.name}: la campanita dice ${centro.acciones} y las tarjetas son otras`,
    );

    // Cada alerta tiene que corresponder a un renglon de rotacion fuera de rango, con los
    // MISMOS numeros. Aqui es donde se caeria si alguien cambiara una formula de un lado.
    ok(
      comprar.verTodasHref === `/inventory/rotacion?desde=${desdeCompra}&hasta=${hasta}`,
      `${s.name}: el "ver todas" de comprar no abre Rotacion en la misma semana de la tarjeta`,
    );

    for (const a of comprar.alertas) {
      // La tarjeta DICE de que ventana salio, asi que se verifica contra esa y no contra la
      // que uno suponga. Es la unica manera de que esta prueba siga sirviendo: comparar una
      // tarjeta de la semana contra el mes daba "falla" aunque las dos estuvieran bien.
      const delMes = a.detalle.includes("al ritmo del mes");
      const r = (delMes ? porNombre : porNombreSemana).get(a.articuloNombre);
      const cual = delMes ? "el mes" : "la semana";
      ok(r !== undefined, `${s.name}: "${a.articuloNombre}" no existe en rotacion`);
      if (!r) continue;
      ok(
        r.estado === "riesgo_faltante",
        `${s.name}: "${a.articuloNombre}" se alerta como compra pero en ${cual} esta en "${r.estado}"`,
      );
      // Y la ventana que la tarjeta dice tiene que ser de verdad la mas rapida de las dos.
      const otra = (delMes ? porNombreSemana : porNombre).get(a.articuloNombre);
      ok(
        otra === undefined || r.consumoDiario >= otra.consumoDiario,
        `${s.name}: "${a.articuloNombre}" dice salir de ${cual} pero la otra ventana consume mas rapido`,
      );
      ok(r.compraSugerida > 0, `${s.name}: "${a.articuloNombre}" se sugiere comprar cero`);
      // La regla que mas dinero cuida de toda la pantalla: nunca se sugiere comprar sobre una
      // existencia negativa, porque ese numero no existe, es un error de captura.
      ok(
        r.existenciaActual >= 0,
        `${s.name}: "${a.articuloNombre}" se sugiere comprar con existencia en rojo (${r.existenciaActual})`,
      );
      ok(
        Math.abs(a.dinero - r.compraSugerida * r.unitCost) < 0.01,
        `${s.name}: el dinero de "${a.articuloNombre}" no es la compra sugerida por su costo`,
      );
    }

    for (const a of noComprar.alertas) {
      const r = porNombre.get(a.articuloNombre);
      if (!r) continue;
      ok(
        r.estado === "sobrestock",
        `${s.name}: "${a.articuloNombre}" se alerta como sobrestock pero esta en "${r.estado}"`,
      );
      ok(
        Math.abs(a.dinero - r.dineroDetenido) < 0.01,
        `${s.name}: el dinero detenido de "${a.articuloNombre}" no cuadra con rotacion`,
      );
      ok(
        a.dinero >= CORTES.dineroDetenidoMinimo,
        `${s.name}: "${a.articuloNombre}" pasa el corte de dinero detenido por abajo`,
      );
    }

    // Una alerta de contar es una de dos cosas, y cada una tiene sus reglas: existencia en
    // rojo (cualquier monto: el problema es el signo, no el tamano) o existencia que vale
    // dinero y lleva rato sin verificarse.
    for (const a of contar.alertas) {
      const r = porNombre.get(a.articuloNombre);
      if (!r) continue;
      ok(
        r.existenciaActual !== 0,
        `${s.name}: "${a.articuloNombre}" se manda a contar sin existencia`,
      );
      if (r.existenciaActual < 0) {
        ok(
          Math.abs(a.dinero - Math.abs(r.existenciaActual) * r.unitCost) < 0.01,
          `${s.name}: la diferencia en rojo de "${a.articuloNombre}" no cuadra con rotacion`,
        );
        ok(
          a.detalle.includes("rojo"),
          `${s.name}: "${a.articuloNombre}" esta en rojo y la tarjeta no lo dice`,
        );
      } else {
        ok(
          Math.abs(a.dinero - r.valorExistencia) < 0.01,
          `${s.name}: el valor de "${a.articuloNombre}" no cuadra con rotacion`,
        );
        ok(
          a.dinero >= CORTES.valorSinContarMinimo,
          `${s.name}: "${a.articuloNombre}" no llega al corte de valor`,
        );
      }
    }

    conteoPorSucursal.push({
      id: s.id,
      name: s.name,
      organizationId: s.organizationId,
      tarjetas: centro.acciones,
    });

    console.log(
      `  ok   ${s.name.padEnd(26)} acciones=${centro.acciones} ` +
        `(comprar ${comprar.alertas.length}/${comprar.total}, ` +
        `sobrestock ${noComprar.alertas.length}/${noComprar.total}, ` +
        `contar ${contar.alertas.length}/${contar.total}, ` +
        `precio ${precio.alertas.length}/${precio.total}, ` +
        `margen ${margen.alertas.length}/${margen.total})` +
        (centro.diasDesdeElConteo === null
          ? "  SIN CONTEO"
          : `  conteo hace ${centro.diasDesdeElConteo} dias`),
    );
  }

  // Las claves tienen que salir IGUALES dos veces seguidas sobre los mismos datos. De eso
  // depende que la campanita se apague: cuenta lo que no esta en la lista de lo ya visto, y
  // si una clave bailara entre un calculo y otro, quedaria prendida para siempre marcando
  // como nuevo algo que ya se vio. Se prueba en la sucursal con mas tarjetas.
  const masCargada = conteoPorSucursal.sort((a, b) => b.tarjetas - a.tarjetas)[0];
  if (masCargada) {
    const unaVez = await calcularAlertas(masCargada.organizationId, masCargada.id);
    const otraVez = await calcularAlertas(masCargada.organizationId, masCargada.id);
    ok(
      clavesVisibles(unaVez).join("|") === clavesVisibles(otraVez).join("|"),
      `${masCargada.name}: las claves cambian entre dos calculos iguales`,
    );
    ok(
      new Set(clavesVisibles(unaVez)).size === clavesVisibles(unaVez).length,
      `${masCargada.name}: hay claves repetidas, y una repetida se contaria dos veces`,
    );
  }

  ok(tarjetas > 0, "no se armo ni una tarjeta en ninguna sucursal");
  console.log(`\n${fallas === 0 ? "todo bien" : `${fallas} fallas`} (${tarjetas} tarjetas)`);
  if (fallas > 0) process.exitCode = 1;
}

main().finally(() => prisma.$disconnect());
