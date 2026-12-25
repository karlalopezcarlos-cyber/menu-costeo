/**
 * Prueba de la conexion con Soft Restaurant Admin (Analytics).
 *
 * Todo lo que escribe vive dentro de una transaccion que al final se revienta a proposito, asi
 * que no queda nada en produccion. Cada escenario va en SU transaccion, porque en Postgres un
 * comando que falla aborta la transaccion entera y lo que siguiera no se podria comprobar.
 *
 * No toca el portal de NationalSoft: el lector de la tabla ya se comprobo contra el HTML real y
 * aqui se prueba con HTML guardado, que es lo que permite correr esto cuantas veces haga falta
 * sin molestar a un sistema ajeno.
 */

// El cifrado necesita AUTH_SECRET y el .env de aqui solo trae DATABASE_URL. Se pone uno de
// mentiras para la prueba; nunca se usa contra produccion.
process.env.AUTH_SECRET ??= "secreto-de-prueba-no-sirve-para-nada-mas";

import { prisma } from "../lib/prisma";
import { cifrar, descifrar, tapada } from "../lib/analytics/cifrado";
import {
  comoLasPideElPortal,
  leerTablaDeProductos,
  type FilaDeReporte,
} from "../lib/analytics/portal";
import { anotarFallo, guardarDescarga, soloElDia } from "../lib/analytics/descargar";
import { todayAsUtcDate, todayDateInputValue, yesterdayAsUtcDate } from "../lib/date-inputs";
import { desviacionPorRedondeo, filasComoRenglones } from "../lib/analytics/cargar";
import { queFaltaPorHacer, ventanaDeDias } from "../lib/analytics/consolidar";
import { claveDeArticulo, explotarFilas } from "../lib/analytics/vendido-hoy";
import { loadOrgRecipeGraph } from "../lib/costing";

let fallas = 0;
function ok(condicion: boolean, que: string) {
  console.log(`  ${condicion ? "ok  " : "FALLA"} ${que}`);
  if (!condicion) fallas++;
}

const creados = { conexiones: [] as string[], descargas: [] as string[] };

// ---------------------------------------------------------------------------------------------
// HTML de ejemplo, copiado de la forma que de verdad devuelve el portal.
// ---------------------------------------------------------------------------------------------

function tablaDeEjemplo(opciones: { encabezadoRaro?: boolean; pieQueNoCuadra?: boolean } = {}) {
  const clave = opciones.encabezadoRaro ? "Codigo" : "Clave";
  const totalPie = opciones.pieQueNoCuadra ? "$9,999.00" : "$2,183.00";
  return `
<div class="card-body">
<table id="reporte_datatable_8640" data-order="[]" class="table table-hover">
  <thead>
    <tr>
      <th>${clave}</th>
      <th>Descripci&#243;n</th>
      <th>Unidades vendidas</th>
      <th class="text-right">Valor venta</th>
      <th class="text-right">Descuentos</th>
      <th class="text-right">Subtotal</th>
      <th class="text-right">Impuestos</th>
      <th class="text-right">Total</th>
      <th class="text-right">Porcentaje ventas</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td>22004</td><td>PROMO JUEVES TRIBU 24</td><td>7.00</td>
      <td class="text-right">$1,743.97</td><td class="text-right">$0.00</td>
      <td class="text-right">$1,743.97</td><td class="text-right">$279.03</td>
      <td class="text-right">$2,023.00</td><td class="text-right">92.67 %</td>
    </tr>
    <tr>
      <td>08001</td><td>PAPAS A LA FRANCESA 300GR</td><td>2.00</td>
      <td class="text-right">$137.93</td><td class="text-right">$0.00</td>
      <td class="text-right">$137.93</td><td class="text-right">$22.07</td>
      <td class="text-right">$160.00</td><td class="text-right">7.33 %</td>
    </tr>
    <tr>
      <td>16029</td><td>R. PAPAS A LA FRANCESA 200GR</td><td>4.00</td>
      <td class="text-right">$0.00</td><td class="text-right">$0.00</td>
      <td class="text-right">$0.00</td><td class="text-right">$0.00</td>
      <td class="text-right">$0.00</td><td class="text-right">0.00 %</td>
    </tr>
    <tr>
      <td></td><td></td><td></td><td class="text-right"></td><td class="text-right"></td>
      <td class="text-right"></td><td class="text-right"></td><td class="text-right"></td>
      <td class="text-right"></td>
    </tr>
  </tbody>
  <tfoot>
    <tr>
      <th></th><th></th><th>13.00</th>
      <th class="text-right">$1,881.90</th><th class="text-right">$0.00</th>
      <th class="text-right">$1,881.90</th><th class="text-right">$301.10</th>
      <th class="text-right">${totalPie}</th><th class="text-right">100.00 %</th>
    </tr>
  </tfoot>
</table>
</div>`;
}

// ---------------------------------------------------------------------------------------------

async function enTransaccion(titulo: string, cuerpo: (tx: never) => Promise<void>) {
  console.log(`\n${titulo}`);
  try {
    await prisma.$transaction(async (tx) => {
      await cuerpo(tx as never);
      throw new Error("ROLLBACK A PROPOSITO");
    });
  } catch (e) {
    if (!(e instanceof Error) || e.message !== "ROLLBACK A PROPOSITO") {
      console.log(`  FALLA revento de verdad: ${e instanceof Error ? e.message : e}`);
      fallas++;
    }
  }
}

function esperaError(fn: () => unknown, parte: string, que: string) {
  try {
    fn();
    ok(false, `${que} (no fallo, y debia)`);
  } catch (e) {
    const mensaje = e instanceof Error ? e.message : String(e);
    ok(mensaje.toLowerCase().includes(parte.toLowerCase()), `${que} ("${mensaje.slice(0, 70)}...")`);
  }
}

/** Una fila del reporte, con lo minimo que importa aqui. */
function fila(descripcion: string, unidades: number, total = 100) {
  return {
    clave: "X",
    descripcion,
    unidades,
    valorVenta: total,
    descuentos: 0,
    subtotal: total,
    impuestos: 0,
    total,
  };
}

async function main() {
  const sucursales = await prisma.sucursal.findMany({
    where: { empresaEnAnalytics: null },
    select: { id: true, name: true, organizationId: true },
    take: 2,
  });
  if (sucursales.length < 2) throw new Error("Hacen falta dos sucursales libres para la prueba.");
  const [tienda, otra] = sucursales;
  console.log(`Sucursales de prueba: ${tienda.name} y ${otra.name}`);

  async function conectar(tx: never) {
    const cliente = tx as unknown as typeof prisma;
    const conexion = await cliente.analyticsConexion.create({
      data: {
        organizationId: tienda.organizationId,
        correo: "prueba@ejemplo.com",
        claveCifrada: cifrar("contrasena-de-mentiras"),
      },
      select: { id: true },
    });
    creados.conexiones.push(conexion.id);
    return conexion;
  }

  // -------------------------------------------------------------------------------------------
  console.log("\nEl cifrado va y viene");
  {
    const secreta = "Contrase\u00f1a C0n Acentos y $imbolos";
    const guardada = cifrar(secreta);
    ok(descifrar(guardada) === secreta, "lo cifrado se vuelve a leer igual");
    ok(!guardada.includes(secreta), "lo guardado no contiene la contrasena en claro");
    ok(guardada.startsWith("v1:"), "lleva version, para poder cambiar de metodo despues");
    ok(cifrar(secreta) !== cifrar(secreta), "dos veces la misma da distinto (no se puede comparar)");
    esperaError(
      () => descifrar(guardada.slice(0, -4) + "AAAA"),
      "volver a capturarla",
      "si alguien altera lo guardado, falla en vez de devolver basura",
    );
    esperaError(() => descifrar("pelado"), "formato esperado", "rechaza algo que no tiene forma");
    ok(tapada("micontrasena") === "m••••••a", "la version tapada no ensena nada");
  }

  // -------------------------------------------------------------------------------------------
  console.log("\nLa tabla del reporte se lee bien");
  {
    const filas = leerTablaDeProductos(tablaDeEjemplo(), "8640");
    ok(filas.length === 3, `lee los 3 productos y deja fuera el renglon vacio (${filas.length})`);
    ok(filas[0].clave === "22004", "saca la clave");
    ok(filas[0].descripcion === "PROMO JUEVES TRIBU 24", "saca la descripcion");
    ok(filas[0].unidades === 7, "saca las unidades");
    ok(filas[0].valorVenta === 1743.97, "quita el signo y las comas de los importes");
    ok(filas[0].impuestos === 279.03, "saca el IVA ya desglosado");
    ok(filas[0].total === 2023, "saca el total");
    ok(
      filas[2].clave === "16029" && filas[2].unidades === 4 && filas[2].total === 0,
      "conserva los componentes en $0.00, que son lo que de verdad salio de la cocina",
    );
  }

  console.log("\nY se niega a leer lo que no entiende");
  {
    esperaError(
      () => leerTablaDeProductos(tablaDeEjemplo({ encabezadoRaro: true }), "8640"),
      "columnas del reporte",
      "si cambian los encabezados no lee nada",
    );
    esperaError(
      () => leerTablaDeProductos(tablaDeEjemplo({ pieQueNoCuadra: true }), "8640"),
      "no se carga nada",
      "si la suma no cuadra con el pie del reporte, se detiene",
    );
    esperaError(
      () => leerTablaDeProductos(tablaDeEjemplo(), "9999"),
      "no trajo la tabla",
      "si pide una empresa que no vino, lo dice",
    );
    esperaError(
      () => leerTablaDeProductos("<html>cualquier cosa</html>", "8640"),
      "no trajo la tabla",
      "no truena con basura",
    );
  }

  console.log("\nLas fechas van como las pide el portal");
  {
    ok(comoLasPideElPortal(new Date(Date.UTC(2026, 11, 24))) === "24/12/2026", "dia/mes/ano");
    ok(comoLasPideElPortal(new Date(Date.UTC(2026, 0, 5))) === "05/01/2026", "con ceros adelante");
  }

  const filasDeEjemplo: FilaDeReporte[] = [
    { clave: "22004", descripcion: "PROMO", unidades: 7, valorVenta: 1743.97, descuentos: 0, subtotal: 1743.97, impuestos: 279.03, total: 2023 },
    { clave: "08001", descripcion: "PAPAS", unidades: 2, valorVenta: 137.93, descuentos: 0, subtotal: 137.93, impuestos: 22.07, total: 160 },
  ];
  const elDia = new Date(Date.UTC(2026, 11, 20));

  // -------------------------------------------------------------------------------------------
  await enTransaccion("Se guarda un dia provisional", async (tx) => {
    const cliente = tx as unknown as typeof prisma;
    const conexion = await conectar(tx);
    const r = await guardarDescarga(tx, {
      organizationId: tienda.organizationId,
      conexionId: conexion.id,
      sucursalId: tienda.id,
      fecha: elDia,
      firme: false,
      filas: filasDeEjemplo,
    });
    ok(r.renglones === 2, "guarda los 2 renglones");
    ok(r.total === 2183, `suma el total (${r.total})`);
    ok(r.firme === false, "queda marcado como provisional");

    const guardado = await cliente.analyticsDescarga.findUnique({
      where: { sucursalId_fecha: { sucursalId: tienda.id, fecha: elDia } },
      select: { filas: true, estado: true },
    });
    ok(guardado?.estado === "BAJADA", "en estado BAJADA, todavia sin convertir a ventas");
    ok(
      JSON.stringify(guardado?.filas).includes("22004"),
      "con los renglones crudos adentro, para poder volver a procesarlos",
    );
  });

  // -------------------------------------------------------------------------------------------
  await enTransaccion("Volver a bajar el mismo dia lo reemplaza, no lo duplica", async (tx) => {
    const cliente = tx as unknown as typeof prisma;
    const conexion = await conectar(tx);
    const base = { organizationId: tienda.organizationId, conexionId: conexion.id, sucursalId: tienda.id, fecha: elDia };

    await guardarDescarga(tx, { ...base, firme: false, filas: filasDeEjemplo });
    const r = await guardarDescarga(tx, { ...base, firme: false, filas: [filasDeEjemplo[0]] });
    ok(r.renglones === 1, "se queda con lo ultimo que se bajo");

    const cuantos = await cliente.analyticsDescarga.count({ where: { sucursalId: tienda.id } });
    ok(cuantos === 1, `un solo renglon por sucursal y dia (${cuantos})`);
  });

  // -------------------------------------------------------------------------------------------
  await enTransaccion("El provisional se vuelve firme en la noche", async (tx) => {
    const conexion = await conectar(tx);
    const base = { organizationId: tienda.organizationId, conexionId: conexion.id, sucursalId: tienda.id, fecha: elDia };

    await guardarDescarga(tx, { ...base, firme: false, filas: [filasDeEjemplo[0]] });
    const r = await guardarDescarga(tx, { ...base, firme: true, filas: filasDeEjemplo });
    ok(r.firme === true, "queda firme");
    ok(r.total === 2183, "con el total completo del dia cerrado");
  });

  // -------------------------------------------------------------------------------------------
  await enTransaccion("Un dia firme NO se pisa con uno provisional", async (tx) => {
    const conexion = await conectar(tx);
    const base = { organizationId: tienda.organizationId, conexionId: conexion.id, sucursalId: tienda.id, fecha: elDia };

    await guardarDescarga(tx, { ...base, firme: true, filas: filasDeEjemplo });
    const r = await guardarDescarga(tx, { ...base, firme: false, filas: [] });
    ok(r.firme === true, "sigue firme");
    ok(r.renglones === 2, `y conserva sus renglones (${r.renglones}), no los vacia`);
  });

  // -------------------------------------------------------------------------------------------
  await enTransaccion("Un fallo no borra lo que ya estaba bien", async (tx) => {
    const cliente = tx as unknown as typeof prisma;
    const conexion = await conectar(tx);
    const base = { organizationId: tienda.organizationId, conexionId: conexion.id, sucursalId: tienda.id, fecha: elDia };

    await guardarDescarga(tx, { ...base, firme: true, filas: filasDeEjemplo });
    await anotarFallo(tx, { ...base, motivo: "Se cayo el portal" });

    const quedo = await cliente.analyticsDescarga.findUnique({
      where: { sucursalId_fecha: { sucursalId: tienda.id, fecha: elDia } },
      select: { estado: true, detalle: true, renglones: true, firme: true },
    });
    ok(quedo?.estado === "ERROR", "queda anotado el error");
    ok(quedo?.detalle === "Se cayo el portal", "con el motivo");
    ok(quedo?.renglones === 2, "pero los renglones de antes siguen ahi");
    ok(quedo?.firme === true, "y sigue siendo firme");
  });

  // -------------------------------------------------------------------------------------------
  await enTransaccion("Un fallo sin nada previo deja constancia igual", async (tx) => {
    const cliente = tx as unknown as typeof prisma;
    const conexion = await conectar(tx);
    await anotarFallo(tx, {
      organizationId: tienda.organizationId,
      conexionId: conexion.id,
      sucursalId: tienda.id,
      fecha: elDia,
      motivo: "Correo o contrasena incorrectos",
    });
    const quedo = await cliente.analyticsDescarga.findUnique({
      where: { sucursalId_fecha: { sucursalId: tienda.id, fecha: elDia } },
      select: { estado: true, renglones: true, detalle: true },
    });
    ok(quedo?.estado === "ERROR" && quedo.renglones === 0, "queda el renglon en error, vacio");
    ok(quedo?.detalle?.includes("contrasena") === true, "diciendo por que");
  });

  // -------------------------------------------------------------------------------------------
  await enTransaccion("Cada dia y cada sucursal van por separado", async (tx) => {
    const cliente = tx as unknown as typeof prisma;
    const conexion = await conectar(tx);
    const otroDia = new Date(Date.UTC(2026, 11, 21));

    await guardarDescarga(tx, { organizationId: tienda.organizationId, conexionId: conexion.id, sucursalId: tienda.id, fecha: elDia, firme: true, filas: filasDeEjemplo });
    await guardarDescarga(tx, { organizationId: tienda.organizationId, conexionId: conexion.id, sucursalId: tienda.id, fecha: otroDia, firme: false, filas: [filasDeEjemplo[0]] });
    await guardarDescarga(tx, { organizationId: otra.organizationId, conexionId: conexion.id, sucursalId: otra.id, fecha: elDia, firme: false, filas: [filasDeEjemplo[1]] });

    ok((await cliente.analyticsDescarga.count({ where: { sucursalId: tienda.id } })) === 2, "dos dias de la primera sucursal");
    ok((await cliente.analyticsDescarga.count({ where: { sucursalId: otra.id } })) === 1, "y uno de la otra, sin mezclarse");
  });

  // -------------------------------------------------------------------------------------------
  await enTransaccion("Una organizacion no puede tener dos conexiones", async (tx) => {
    await conectar(tx);
    let truena = false;
    try {
      await conectar(tx);
    } catch {
      truena = true;
    }
    ok(truena, "la base lo impide");
  });

  // -------------------------------------------------------------------------------------------
  console.log("\nSolo el dia, sin la hora");
  {
    const conHora = new Date(Date.UTC(2026, 11, 24, 18, 45, 30));
    ok(soloElDia(conHora).toISOString() === "2026-12-24T00:00:00.000Z", "se queda la fecha pelada");
  }

  // -------------------------------------------------------------------------------------------
  console.log("\nEl dia es el de Mexico, no el del servidor");
  {
    // La trampa: despues de las 6 de la tarde en Mexico, en UTC ya es otro dia. Justo la hora
    // en que un restaurante quiere mirar como va. Con new Date() se pedia un dia que no ha
    // empezado y el portal contestaba vacio, sin error.
    const enMexico = todayDateInputValue();
    ok(
      todayAsUtcDate().toISOString().slice(0, 10) === enMexico,
      `hoy es ${enMexico} aqui, no ${new Date().toISOString().slice(0, 10)} del servidor`,
    );
    ok(
      todayAsUtcDate().toISOString().endsWith("T00:00:00.000Z"),
      "y viene a medianoche, que es como se guarda una columna DATE",
    );
    const diferencia =
      (todayAsUtcDate().getTime() - yesterdayAsUtcDate().getTime()) / 86400000;
    ok(diferencia === 1, `ayer es justo un dia antes (${diferencia})`);
    ok(
      comoLasPideElPortal(todayAsUtcDate()) ===
        enMexico.split("-").reverse().join("/"),
      `y al portal se le pide como ${comoLasPideElPortal(todayAsUtcDate())}`,
    );
  }

  // -------------------------------------------------------------------------------------------
  console.log("\nDe renglon del reporte a venta de Fondo");
  {
    const f = (clave: string, unidades: number, total: number) => ({
      clave,
      descripcion: clave,
      unidades,
      valorVenta: total,
      descuentos: 0,
      subtotal: total,
      impuestos: 0,
      total,
    });

    const r = filasComoRenglones([f("22004", 15, 4335), f("16029", 4, 0), f("08001", 2, 166)]);
    ok(r[0].precioUnitario === 289, `la promo queda a $${r[0].precioUnitario} la pieza`);
    ok(r[1].precioUnitario === 0, "un componente en $0.00 queda en cero, no en Infinity");
    ok(r[2].precioUnitario === 83, `las papas quedan a $${r[2].precioUnitario}`);
    ok(
      r.every((x) => x.cantidad * x.precioUnitario >= 0),
      "ninguna cantidad por precio sale negativa",
    );

    // La trampa: un renglon sin unidades. Dividir entre cero da Infinity y eso acabaria
    // guardado como precio, o reventando el Decimal al escribir.
    const cero = filasComoRenglones([f("X", 0, 150)]);
    ok(Number.isFinite(cero[0].precioUnitario), "un renglon sin unidades no produce Infinity");
    ok(cero[0].precioUnitario === 0, "y se queda en cero");

    ok(
      desviacionPorRedondeo([f("22004", 15, 4335), f("08001", 2, 166)]) === 0,
      "con precios de carta no se pierde ni un centavo al redondear",
    );
    // 100 / 3 = 33.3333 -> 33.33 x 3 = 99.99. Un centavo que hay que confesar, no esconder.
    const desv = desviacionPorRedondeo([f("Y", 3, 100)]);
    ok(desv === -0.01, `y cuando no divide parejo lo dice (${desv})`);
  }

  // -------------------------------------------------------------------------------------------
  console.log("\nQue dias se ponen al dia solos");
  {
    const v = ventanaDeDias("2026-12-25");
    ok(v.length === 7, `son 7 dias (${v.length})`);
    ok(v[v.length - 1] === "2026-12-24", `el ultimo es ayer (${v[v.length - 1]})`);
    ok(!v.includes("2026-12-25"), "hoy NO entra: todavia esta corriendo");
    ok(v[0] === "2026-12-18", `el primero es el mas viejo (${v[0]})`);
    // Cruzar el mes a mano es de los errores clasicos.
    ok(ventanaDeDias("2027-01-02")[0] === "2026-12-26", "cruza el fin de anio sin inventar dias");
    ok(ventanaDeDias("2026-03-02", 3)[0] === "2026-02-27", "y cruza febrero");

    const dias = ["2026-12-22", "2026-12-23", "2026-12-24"];
    const suc = ["s1"];
    const sinNada = new Map();

    // LA regla: un dia con ventas capturadas no se toca solo. Cargarlo encima las
    // reemplazaria, y hacerlo sin que nadie lo pida seria pisar en silencio lo que alguien
    // tecleo a mano.
    const conVentas = new Set(["s1|2026-12-23"]);
    const r1 = queFaltaPorHacer(dias, suc, conVentas, sinNada, null);
    ok(r1.length === 2, `el dia que ya tiene ventas se deja en paz (${r1.length} de 3)`);
    ok(!r1.some((x) => x.fecha === "2026-12-23"), "y es justo ese el que se dejo");

    // Que hacer segun como quedo la descarga
    const estados = new Map([
      ["s1|2026-12-22", { firme: true, procesada: true, conError: false }],
      ["s1|2026-12-23", { firme: true, procesada: false, conError: false }],
      ["s1|2026-12-24", { firme: false, procesada: false, conError: false }],
    ]);
    const r2 = queFaltaPorHacer(dias, suc, new Set(), estados, null);
    ok(!r2.some((x) => x.fecha === "2026-12-22"), "firme y ya cargado: no se vuelve a tocar");
    const soloCarga = r2.find((x) => x.fecha === "2026-12-23");
    ok(soloCarga?.soloCargar === true, "firme sin cargar: solo se carga, no se vuelve a bajar");
    const reBajar = r2.find((x) => x.fecha === "2026-12-24");
    ok(reBajar?.soloCargar === false, "provisional: se vuelve a bajar ya cerrado");

    const conError = new Map([
      ["s1|2026-12-22", { firme: true, procesada: true, conError: true }],
    ]);
    const r3 = queFaltaPorHacer(["2026-12-22"], suc, new Set(), conError, null);
    ok(r3[0]?.soloCargar === false, "bajado con error: se intenta completo otra vez");

    // Antes de que existiera la conexion no hay nada que consolidar: si no, conectarla hoy
    // jalaria una semana de historia encima de lo que ya estaba capturado.
    const r4 = queFaltaPorHacer(dias, suc, new Set(), sinNada, "2026-12-24");
    ok(r4.length === 1 && r4[0].fecha === "2026-12-24", `no se va antes de la conexion (${r4.length})`);

    // Dos sucursales no se mezclan
    const r5 = queFaltaPorHacer(["2026-12-24"], ["s1", "s2"], new Set(["s1|2026-12-24"]), sinNada, null);
    ok(r5.length === 1 && r5[0].sucursalId === "s2", "lo de una sucursal no tapa lo de la otra");
  }

  // -------------------------------------------------------------------------------------------
  console.log("\nLo vendido hoy, explotado a productos (contra recetas de verdad)");
  {
    // Contra el grafo real de una sucursal con recetas: una receta inventada no comprobaria
    // nada, porque lo que puede fallar es justo el trato con las recetas que ya existen.
    const suc = await prisma.sucursal.findFirst({
      where: { dishAliases: { some: { recipeId: { not: null } } } },
      select: { id: true, name: true, organizationId: true },
    });
    if (!suc) {
      console.log("  (no hay sucursal con equivalencias; se salta)");
    } else {
      const alias = await prisma.dishAlias.findMany({
        where: { sucursalId: suc.id, recipeId: { not: null }, ignored: false },
        select: { normalizedName: true, recipeId: true, externalName: true },
      });
      const graph = await loadOrgRecipeGraph(suc.organizationId, suc.id, { conHistorial: true });
      const mapa = new Map(alias.map((a) => [a.normalizedName, a.recipeId as string]));
      const hoy = new Date();

      // Uno que de verdad consuma algo, para no comprobar contra una receta vacia.
      let conConsumo: string | null = null;
      for (const a of alias) {
        const r = explotarFilas(
          [fila(a.externalName, 1)],
          mapa,
          graph,
          hoy,
        );
        if (r.porArticulo.size > 0) {
          conConsumo = a.externalName;
          break;
        }
      }

      if (!conConsumo) {
        console.log("  (ninguna receta de esa sucursal consume nada; se salta)");
      } else {
        const una = explotarFilas([fila(conConsumo, 1)], mapa, graph, hoy);
        const tres = explotarFilas([fila(conConsumo, 3)], mapa, graph, hoy);
        ok(una.porArticulo.size > 0, `"${conConsumo}" consume ${una.porArticulo.size} articulos`);
        ok(una.platillos === 1 && tres.platillos === 3, "cuenta los platillos vendidos");

        const [clave, uno] = [...una.porArticulo.entries()][0];
        const triple = tres.porArticulo.get(clave) ?? 0;
        ok(
          Math.abs(triple - uno * 3) < 1e-9,
          `vender 3 consume el triple que vender 1 (${uno} -> ${triple})`,
        );

        // La trampa: un renglon sin unidades no debe consumir nada.
        const cero = explotarFilas([fila(conConsumo, 0)], mapa, graph, hoy);
        ok(cero.porArticulo.size === 0, "un renglon en 0 unidades no descuenta nada");
        ok(cero.sinReceta.length === 0, "y tampoco se reporta como sin receta");

        // Lo que no tiene equivalencia se reporta, no se traga en silencio: ese consumo NO
        // esta descontado y quien mire la pantalla tiene que saberlo.
        const desconocido = explotarFilas(
          [fila("ESTO NO EXISTE EN NINGUN MENU 12345", 2)],
          mapa,
          graph,
          hoy,
        );
        ok(desconocido.porArticulo.size === 0, "un platillo sin receta no descuenta");
        ok(desconocido.sinReceta.length === 1, "pero si se reporta");
        ok(desconocido.platillos === 0, "y no se cuenta entre los platillos descontados");

        // Dos renglones del mismo platillo se suman en vez de pisarse.
        const dosVeces = explotarFilas([fila(conConsumo, 1), fila(conConsumo, 1)], mapa, graph, hoy);
        ok(
          Math.abs((dosVeces.porArticulo.get(clave) ?? 0) - uno * 2) < 1e-9,
          "dos renglones del mismo platillo se suman",
        );
        ok(clave.startsWith("producto:") || clave.startsWith("subreceta:"), `la clave es ${clave.split(":")[0]}`);
        ok(
          claveDeArticulo("producto", "abc") === "producto:abc",
          "la clave se arma igual que la que busca la pantalla",
        );
      }
    }
  }

  // -------------------------------------------------------------------------------------------
  console.log("\nComprobando que no quedo nada (por id, no por nombre)");
  const conexionesVivas = await prisma.analyticsConexion.count({
    where: { id: { in: creados.conexiones } },
  });
  ok(conexionesVivas === 0, `0 de ${creados.conexiones.length} conexiones sobrevivieron`);
  const descargasVivas = await prisma.analyticsDescarga.count({
    where: { sucursalId: { in: [tienda.id, otra.id] } },
  });
  ok(descargasVivas === 0, `0 descargas sobrevivieron`);

  console.log(fallas === 0 ? "\ntodo bien" : `\n${fallas} fallas`);
  process.exitCode = fallas === 0 ? 0 : 1;
}

main().finally(() => prisma.$disconnect());
