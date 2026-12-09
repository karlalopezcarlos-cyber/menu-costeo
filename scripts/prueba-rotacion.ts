/**
 * Pruebas de Rotacion y cobertura.
 *
 * Dos mitades. La primera prueba las formulas solas, con numeros a mano, empezando por el
 * ejemplo exacto de la solicitud (18 dias, 55 kg, $5,500). La segunda corre el calculo completo
 * contra la base de produccion, SOLO DE LECTURA, y comprueba que cuadre con el kardex: que el
 * consumo sea el que dicen los movimientos, que las compras y los traspasos no se cuelen como
 * consumo, y que la existencia sea la misma que muestra el inventario al corte.
 *
 *   npx --no-install tsx --env-file=.env scripts/prueba-rotacion.ts
 */
import { prisma } from "../lib/prisma";
import {
  computeRotacionYCobertura,
  diasDelPeriodo,
  medirArticulo,
  resumirRotacion,
  type DatosDelArticulo,
} from "../lib/rotacion";
import { computeInventarioAlCorte, loadKardexRows } from "../lib/kardex";

let fallas = 0;
let total = 0;

function checa(condicion: boolean, mensaje: string) {
  total++;
  if (!condicion) {
    fallas++;
    console.log(`  FALLA: ${mensaje}`);
  }
}

function casiIgual(a: number | null, b: number, mensaje: string, tolerancia = 0.01) {
  checa(a !== null && Math.abs(a - b) <= tolerancia, `${mensaje} (esperaba ${b}, llego ${a})`);
}

/** Los valores de un articulo que no estorba, para escribir solo lo que importa en cada caso. */
const base: DatosDelArticulo = {
  existenciaActual: 0,
  unitCost: 0,
  consumoPeriodo: 0,
  inventarioPromedio: 0,
  dias: 30,
  diasObjetivo: 7,
  diasReposicion: 2,
  diasSeguridad: 0,
  enTransito: 0,
  huboMovimiento: false,
};

function pruebaDelEjemplo() {
  console.log("\n--- El ejemplo de la solicitud ---");

  // Existencia 90 kg, consumo 150 kg en 30 dias, costo $100, objetivo 7 dias.
  const m = medirArticulo({
    ...base,
    existenciaActual: 90,
    unitCost: 100,
    consumoPeriodo: 150,
    inventarioPromedio: 90,
    dias: 30,
    diasObjetivo: 7,
    huboMovimiento: true,
  });

  casiIgual(m.consumoDiario, 5, "Consumo diario");
  casiIgual(m.coberturaActual, 18, "Cobertura actual");
  casiIgual(m.existenciaIdeal, 35, "Existencia ideal");
  casiIgual(m.sobrestock, 55, "Sobrestock");
  casiIgual(m.dineroDetenido, 5500, "Dinero detenido");
  casiIgual(m.compraSugerida, 0, "Compra sugerida");
  checa(m.estado === "sobrestock", `Estado: esperaba sobrestock, llego ${m.estado}`);
}

function pruebaDeLasFormulas() {
  console.log("\n--- Las formulas ---");

  // Rotacion: consumo entre inventario promedio.
  const rot = medirArticulo({ ...base, consumoPeriodo: 150, inventarioPromedio: 50, huboMovimiento: true });
  casiIgual(rot.rotacion, 3, "Rotacion con promedio 50 y consumo 150");
  casiIgual(rot.diasInventario, 10, "Dias de inventario (50 / 5 diarios)");

  // Nada se divide entre cero. Con existencia parada y cero consumo la rotacion SI es 0 -roto
  // cero veces, que es un dato y no una division fallida-, pero la cobertura y los dias de
  // inventario son infinitos: eso es lo que se devuelve como null.
  const quieto = medirArticulo({ ...base, existenciaActual: 40, inventarioPromedio: 40 });
  checa(quieto.rotacion === 0, `Existencia parada: la rotacion es 0, llego ${quieto.rotacion}`);
  checa(quieto.coberturaActual === null, `Sin consumo la cobertura debe ser null, llego ${quieto.coberturaActual}`);
  checa(quieto.diasInventario === null, `Sin consumo los dias deben ser null, llego ${quieto.diasInventario}`);
  checa(quieto.estado === "sin_movimiento", `Esperaba sin_movimiento, llego ${quieto.estado}`);

  // Con movimientos pero sin consumo: es otro problema, y se dice distinto.
  const soloCompras = medirArticulo({ ...base, existenciaActual: 40, huboMovimiento: true });
  checa(soloCompras.estado === "sin_datos", `Esperaba sin_datos, llego ${soloCompras.estado}`);

  // Sin inventario promedio pero con consumo: tampoco se divide entre cero.
  const sinPromedio = medirArticulo({ ...base, consumoPeriodo: 30, inventarioPromedio: 0, huboMovimiento: true });
  checa(sinPromedio.rotacion === null, `Promedio en cero: rotacion null, llego ${sinPromedio.rotacion}`);
  checa(sinPromedio.diasInventario === 0, `Promedio en cero: dias 0, llego ${sinPromedio.diasInventario}`);

  // Riesgo de faltante: la cobertura no alcanza para que llegue la reposicion.
  const riesgo = medirArticulo({
    ...base,
    existenciaActual: 3,
    consumoPeriodo: 60,
    diasReposicion: 3,
    huboMovimiento: true,
  });
  casiIgual(riesgo.coberturaActual, 1.5, "Cobertura de 3 con consumo diario 2");
  checa(riesgo.estado === "riesgo_faltante", `Esperaba riesgo_faltante, llego ${riesgo.estado}`);

  // El faltante gana sobre el sobrestock si alguien configura los dias al reves.
  const alReves = medirArticulo({
    ...base,
    existenciaActual: 10,
    consumoPeriodo: 60,
    diasObjetivo: 2,
    diasReposicion: 9,
    huboMovimiento: true,
  });
  checa(alReves.estado === "riesgo_faltante", `Con reposicion mayor al objetivo gana el faltante, llego ${alReves.estado}`);

  // En el filo: cobertura exactamente igual al objetivo es correcto, no sobrestock.
  const filo = medirArticulo({ ...base, existenciaActual: 14, consumoPeriodo: 60, diasObjetivo: 7, huboMovimiento: true });
  casiIgual(filo.coberturaActual, 7, "Cobertura en el filo del objetivo");
  checa(filo.estado === "correcto", `Justo en el objetivo es correcto, llego ${filo.estado}`);
  casiIgual(filo.sobrestock, 0, "Justo en el objetivo no hay sobrestock");

  // Un inventario promedio negativo no produce "-158 dias": produce nada.
  const promedioEnRojo = medirArticulo({
    ...base,
    existenciaActual: -5,
    consumoPeriodo: 60,
    inventarioPromedio: -11,
    huboMovimiento: true,
  });
  checa(
    promedioEnRojo.diasInventario === null,
    `Con inventario promedio negativo los dias deben ser null, llego ${promedioEnRojo.diasInventario}`,
  );
  checa(
    promedioEnRojo.rotacion === null,
    `Con inventario promedio negativo la rotacion debe ser null, llego ${promedioEnRojo.rotacion}`,
  );

  // Existencia negativa: no truena y sale como faltante.
  const negativa = medirArticulo({ ...base, existenciaActual: -12, unitCost: 80, consumoPeriodo: 60, huboMovimiento: true });
  checa(Number.isFinite(negativa.coberturaActual ?? 0), "Existencia negativa no produce NaN ni Infinity");
  casiIgual(negativa.coberturaActual, -6, "Cobertura de una existencia negativa");
  casiIgual(negativa.sobrestock, 0, "Una existencia negativa no puede tener sobrestock");
  casiIgual(negativa.dineroDetenido, 0, "Una existencia negativa no detiene dinero");
  checa(negativa.estado === "riesgo_faltante", `Existencia negativa es faltante, llego ${negativa.estado}`);

  // Compra sugerida: ideal + seguridad - existencia - transito, y nunca negativa.
  const compra = medirArticulo({
    ...base,
    existenciaActual: 10,
    consumoPeriodo: 60,
    diasObjetivo: 7,
    diasSeguridad: 3,
    huboMovimiento: true,
  });
  // Consumo diario 2 -> ideal 14, seguridad 6, menos 10 de existencia = 10.
  casiIgual(compra.compraSugerida, 10, "Compra sugerida con stock de seguridad");

  const conTransito = medirArticulo({ ...compra_datos(), enTransito: 6 });
  casiIgual(conTransito.compraSugerida, 4, "Lo que ya viene en camino se descuenta");

  const yaLlego = medirArticulo({ ...compra_datos(), enTransito: 999 });
  casiIgual(yaLlego.compraSugerida, 0, "La compra sugerida nunca es negativa");

  function compra_datos(): DatosDelArticulo {
    return {
      ...base,
      existenciaActual: 10,
      consumoPeriodo: 60,
      diasObjetivo: 7,
      diasSeguridad: 3,
      huboMovimiento: true,
    };
  }

  // Los dias del periodo cuentan los dos extremos.
  checa(diasDelPeriodo("2026-12-01", "2026-12-30") === 30, "Del 1 al 30 son 30 dias");
  checa(diasDelPeriodo("2026-12-08", "2026-12-08") === 1, "Un solo dia es 1 dia");
  checa(diasDelPeriodo("2026-12-30", "2026-12-01") === 0, "Un rango al reves da 0 y no un negativo");

  // El resumen pesa los dias de inventario por valor: lo barato no mueve el promedio.
  const resumen = resumirRotacion([
    {
      ...renglonVacio(),
      valorExistencia: 10_000,
      diasInventario: 10,
    },
    {
      ...renglonVacio(),
      valorExistencia: 10,
      diasInventario: 400,
    },
  ]);
  checa(
    resumen.diasInventarioPromedio !== null && resumen.diasInventarioPromedio < 11,
    `Un articulo de $10 no puede jalar el promedio a 200 dias (llego ${resumen.diasInventarioPromedio})`,
  );
}

function renglonVacio() {
  return {
    articuloId: "x",
    articuloTipo: "producto" as const,
    articuloNombre: "X",
    categoryId: null,
    categoryName: null,
    unitLabel: "KG",
    existenciaActual: 0,
    existenciaNegativa: false,
    unitCost: 0,
    valorExistencia: 0,
    consumoPeriodo: 0,
    mermaPeriodo: 0,
    comprasPeriodo: 0,
    traspasosEntrada: 0,
    traspasosSalida: 0,
    consumoDiario: 0,
    inventarioPromedio: 0,
    promedioEstimado: false,
    rotacion: null,
    diasInventario: null as number | null,
    coberturaActual: null,
    diasObjetivo: 7,
    diasReposicion: 2,
    diasSeguridad: 0,
    origenDias: "negocio" as const,
    existenciaIdeal: 0,
    sobrestock: 0,
    dineroDetenido: 0,
    enTransito: 0,
    compraSugerida: 0,
    estado: "correcto" as const,
  };
}

/**
 * Contra la base de produccion, solo lectura: que lo que dice la pantalla sea exactamente lo
 * que dicen los movimientos del kardex.
 */
async function pruebaContraProduccion() {
  console.log("\n--- Contra la base (solo lectura) ---");

  const hasta = "2026-12-08";
  const desde = "2026-11-08";

  // Las sucursales que de verdad tienen movimiento; en una vacia no se comprueba nada.
  const candidatas = await prisma.sucursal.findMany({
    select: { id: true, name: true, organizationId: true },
  });

  let probadas = 0;
  for (const s of candidatas) {
    const movimientos = await loadKardexRows(s.organizationId, s.id, { dateFrom: desde, dateTo: hasta });
    if (movimientos.length === 0) continue;
    probadas++;
    if (probadas > 2) break;

    const r = await computeRotacionYCobertura(s.organizationId, s.id, desde, hasta);
    console.log(`  ${s.name}: ${movimientos.length} movimientos, ${r.renglones.length} articulos`);

    checa(r.dias === 31, `Del ${desde} al ${hasta} son 31 dias, llegaron ${r.dias}`);

    // 1. El consumo de cada renglon es exactamente la suma de sus salidas operativas.
    const porArticulo = new Map<string, { consumo: number; merma: number; compras: number; traspasos: number }>();
    for (const m of movimientos) {
      const k = `${m.articuloTipo}:${m.articuloId}`;
      const c = porArticulo.get(k) ?? { consumo: 0, merma: 0, compras: 0, traspasos: 0 };
      if (m.type === "venta" || m.type === "produccion_salida" || m.type === "transformacion_salida" || m.type === "servicio" || m.type === "pruebas") {
        c.consumo += -m.qtyDelta;
      } else if (m.type === "merma") c.merma += -m.qtyDelta;
      else if (m.type === "compra") c.compras += m.qtyDelta;
      else if (m.type === "requisicion_entrada" || m.type === "requisicion_salida") c.traspasos += Math.abs(m.qtyDelta);
      porArticulo.set(k, c);
    }

    let consumoOk = 0;
    let mermaOk = 0;
    for (const renglon of r.renglones) {
      const k = `${renglon.articuloTipo}:${renglon.articuloId}`;
      const c = porArticulo.get(k) ?? { consumo: 0, merma: 0, compras: 0, traspasos: 0 };
      if (Math.abs(renglon.consumoPeriodo - c.consumo) <= 0.01) consumoOk++;
      if (Math.abs(renglon.mermaPeriodo - c.merma) <= 0.01) mermaOk++;
    }
    checa(consumoOk === r.renglones.length, `El consumo no cuadra con el kardex en ${r.renglones.length - consumoOk} articulos`);
    checa(mermaOk === r.renglones.length, `La merma no cuadra con el kardex en ${r.renglones.length - mermaOk} articulos`);

    // 2. Ni una compra ni un traspaso se colo como consumo.
    const soloEntradas = r.renglones.filter((x) => {
      const c = porArticulo.get(`${x.articuloTipo}:${x.articuloId}`);
      return c && c.consumo === 0 && (c.compras > 0 || c.traspasos > 0);
    });
    checa(
      soloEntradas.every((x) => x.consumoPeriodo === 0),
      `Hay articulos que solo tuvieron compras o traspasos y les aparece consumo`,
    );
    if (soloEntradas.length > 0) {
      console.log(`    ${soloEntradas.length} articulos con solo compras/traspasos: ninguno cuenta como consumo`);
    }

    // 3. La existencia es la misma que la del inventario al corte. Si no, hay dos verdades.
    const corte = await computeInventarioAlCorte(s.organizationId, s.id, hasta);
    const saldoDelCorte = new Map(corte.rows.map((x) => [`${x.articuloTipo}:${x.articuloId}`, x.saldo]));
    const iguales = r.renglones.filter(
      (x) => Math.abs((saldoDelCorte.get(`${x.articuloTipo}:${x.articuloId}`) ?? NaN) - x.existenciaActual) <= 0.01,
    );
    checa(
      iguales.length === r.renglones.length,
      `La existencia no coincide con el inventario al corte en ${r.renglones.length - iguales.length} articulos`,
    );
    checa(r.renglones.length === corte.rows.length, `Esperaba ${corte.rows.length} articulos, llegaron ${r.renglones.length}`);

    // 4. Ningun numero salio roto.
    const rotos = r.renglones.filter((x) =>
      [x.consumoDiario, x.inventarioPromedio, x.existenciaIdeal, x.sobrestock, x.dineroDetenido, x.compraSugerida]
        .some((n) => !Number.isFinite(n)),
    );
    checa(rotos.length === 0, `${rotos.length} articulos con NaN o Infinity: ${rotos.slice(0, 3).map((x) => x.articuloNombre).join(", ")}`);

    // 5. El sobrestock nunca es negativo y la compra sugerida tampoco.
    checa(r.renglones.every((x) => x.sobrestock >= 0), "Hay sobrestock negativo");
    const diasEnRojo = r.renglones.filter((x) => x.diasInventario !== null && x.diasInventario < 0);
    checa(
      diasEnRojo.length === 0,
      `${diasEnRojo.length} articulos con dias de inventario negativos: ${diasEnRojo.slice(0, 3).map((x) => `${x.articuloNombre} (${x.diasInventario})`).join(", ")}`,
    );
    checa(r.renglones.every((x) => x.compraSugerida >= 0), "Hay compra sugerida negativa");

    // 6. Los articulos sin consumo no traen rotacion inventada.
    const sinConsumo = r.renglones.filter((x) => x.consumoPeriodo === 0);
    // La cobertura y los dias de inventario si serian una division entre cero. La rotacion no:
    // con existencia parada y cero consumo, roto cero veces, y ese 0 es justo lo que delata el
    // inventario muerto cuando se ordena de menor a mayor.
    checa(
      sinConsumo.every((x) => x.coberturaActual === null && x.diasInventario === null),
      `Hay articulos sin consumo con cobertura o dias de inventario calculados`,
    );
    checa(
      sinConsumo.every((x) => x.rotacion === null || x.rotacion === 0),
      `Hay articulos sin consumo con una rotacion distinta de cero`,
    );
    checa(
      sinConsumo.every((x) => x.estado === "sin_movimiento" || x.estado === "sin_datos"),
      `Hay articulos sin consumo con un estado que no lo dice`,
    );

    // 7. El dinero detenido es el sobrestock al costo vigente.
    const dineroOk = r.renglones.every(
      (x) => Math.abs(x.dineroDetenido - x.sobrestock * x.unitCost) <= 0.02,
    );
    checa(dineroOk, "El dinero detenido no es el sobrestock por el costo vigente");

    // 8. El resumen es la suma de la tabla.
    const suma = r.renglones.reduce((t, x) => t + x.dineroDetenido, 0);
    casiIgual(r.resumen.dineroDetenido, Math.round(suma * 100) / 100, "El resumen suma el dinero detenido de la tabla", 0.05);

    // 9. Y recalculado sobre un subconjunto, sigue cuadrando: es lo que hace el filtro.
    const mitad = r.renglones.slice(0, Math.ceil(r.renglones.length / 2));
    const resumenMitad = resumirRotacion(mitad);
    checa(resumenMitad.articulos === mitad.length, "El resumen filtrado cuenta mal los articulos");
    casiIgual(
      resumenMitad.dineroDetenido,
      Math.round(mitad.reduce((t, x) => t + x.dineroDetenido, 0) * 100) / 100,
      "El resumen filtrado no suma lo filtrado",
      0.05,
    );

    const conSobrestock = r.renglones.filter((x) => x.estado === "sobrestock");
    const enRiesgo = r.renglones.filter((x) => x.estado === "riesgo_faltante");
    console.log(
      `    ${conSobrestock.length} con sobrestock, ${enRiesgo.length} en riesgo, ` +
        `$${r.resumen.dineroDetenido.toLocaleString("es-MX")} detenidos, ` +
        `${r.resumen.diasInventarioPromedio ?? "?"} dias promedio`,
    );
  }

  checa(probadas > 0, "No se encontro ninguna sucursal con movimientos para probar");
}

async function main() {
  pruebaDelEjemplo();
  pruebaDeLasFormulas();
  await pruebaContraProduccion();
  console.log(`\n${total} comprobaciones, ${fallas} fallas.`);
  if (fallas > 0) process.exitCode = 1;
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
