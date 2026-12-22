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
import { POR_GRUPO } from "../lib/alertas/tipos";
import { clavesVisibles } from "../lib/alertas/vistas";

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

async function main() {
  const sucursales = await prisma.sucursal.findMany({
    where: { isActive: true },
    orderBy: { name: "asc" },
    select: { id: true, name: true, organizationId: true },
  });

  const hasta = new Date().toISOString().slice(0, 10);
  const desde = haceDias(30);

  for (const s of sucursales) {
    const [centro, rotacion] = await Promise.all([
      calcularAlertas(s.organizationId, s.id),
      computeRotacionYCobertura(s.organizationId, s.id, desde, hasta),
    ]);
    const porNombre = new Map(rotacion.renglones.map((r) => [r.articuloNombre, r]));

    const [comprar, noComprar, contar] = centro.grupos;
    ok(comprar.tipo === "comprar", `${s.name}: los grupos no vienen en el orden esperado`);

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
    for (const a of comprar.alertas) {
      const r = porNombre.get(a.articuloNombre);
      ok(r !== undefined, `${s.name}: "${a.articuloNombre}" no existe en rotacion`);
      if (!r) continue;
      ok(
        r.estado === "riesgo_faltante",
        `${s.name}: "${a.articuloNombre}" se alerta como compra pero esta en "${r.estado}"`,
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
        `contar ${contar.alertas.length}/${contar.total})` +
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
