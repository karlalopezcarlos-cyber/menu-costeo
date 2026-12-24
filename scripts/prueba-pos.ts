/**
 * La puerta por la que el punto de venta deja sus ventas: que solo abra con la llave correcta,
 * que guarde el envio tal como llego, y que lo que llega a una sucursal no caiga en otra.
 *
 * ESCRIBE Y SE DESHACE. Cada escenario vive dentro de una transaccion que al final se revienta
 * a proposito, asi que corre contra produccion sin dejar nada. Al terminar se vuelve a
 * preguntar por los ids creados --por id, no por nombre-- para comprobar que no quedo ninguno.
 *
 * Cada escenario abre su propia transaccion: en Postgres un comando que falla aborta la
 * transaccion entera, asi que compartir una haria que la primera caida tumbara a las demas.
 *
 * OJO: necesita la migracion 20261224070000_conexion_con_punto_de_venta aplicada.
 *
 *   npx --no-install tsx --env-file=.env scripts/prueba-pos.ts
 */
import { prisma } from "../lib/prisma";
import { nuevoToken, recibirEnvio, recibirTextoIlegible, tokenDeLaPeticion } from "../lib/pos/recepcion";
import type { Prisma } from "../generated/prisma/client";

const REVENTAR = "ROLLBACK A PROPOSITO";

let fallas = 0;
function ok(condicion: boolean, mensaje: string) {
  if (condicion) {
    console.log(`  ok   ${mensaje}`);
    return;
  }
  fallas += 1;
  console.log(`  FALLA ${mensaje}`);
}

const creados = { conexiones: [] as string[], envios: [] as string[] };

/**
 * Compara dos JSON sin que el orden de las llaves importe.
 *
 * Hace falta porque Postgres guarda jsonb con las llaves reacomodadas: comparar el texto
 * serializado probaria como almacena Postgres, no si conservamos el dato.
 */
function mismoJson(a: unknown, b: unknown): boolean {
  const ordenado = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(ordenado);
    if (v && typeof v === "object") {
      return Object.fromEntries(
        Object.entries(v as Record<string, unknown>)
          .sort(([x], [y]) => x.localeCompare(y))
          .map(([k, valor]) => [k, ordenado(valor)]),
      );
    }
    return v;
  };
  return JSON.stringify(ordenado(a)) === JSON.stringify(ordenado(b));
}

type Tx = Prisma.TransactionClient;

async function enTransaccion(nombre: string, cuerpo: (tx: Tx) => Promise<void>) {
  console.log(`\n${nombre}`);
  try {
    await prisma.$transaction(async (tx) => {
      await cuerpo(tx as Tx);
      throw new Error(REVENTAR);
    });
  } catch (error) {
    if (!(error instanceof Error) || error.message !== REVENTAR) throw error;
  }
}

/** Un envio como el que manda Soft Restaurant, con los nombres del manual. */
function envioDeEjemplo(idEmpresa = "SR11.0L05MX08394") {
  return {
    IdEmpresa: idEmpresa,
    Ventas: [
      {
        Estacion: "CAJATWJ",
        Almacen: "1",
        FechaVenta: "2026-12-24T12:27:12",
        NumeroOrden: "51795",
        IdCliente: "",
        IdUsuario: "GERENCIAS",
        Total: 120.0,
        Area: "SALON",
        Conceptos: [
          {
            IdProducto: "01005",
            Descripcion: "ALITAS BBQ",
            Movimiento: 1,
            Cantidad: 1.0,
            PrecioUnitario: 50.0,
            ImporteSinImpuestos: 43.1034,
            Descuento: 0.0,
            Impuestos: [{ Impuesto: "IVA", Tasa: 0.16, Importe: 6.896551 }],
          },
          {
            IdProducto: "01009",
            Descripcion: "BONELESS",
            Movimiento: 1,
            Cantidad: 1.0,
            PrecioUnitario: 70.0,
            ImporteSinImpuestos: 60.3448,
            Descuento: 0.0,
            Impuestos: [{ Impuesto: "IVA", Tasa: 0.16, Importe: 9.655172 }],
          },
        ],
        Pagos: [
          { FormaPago: "Tarjeta de Débito", Importe: 100.0, Propina: 20.0 },
          { FormaPago: "Efectivo", Importe: 20.0, Propina: 0.0 },
        ],
      },
    ],
  };
}

async function main() {
  const sucursal = await prisma.sucursal.findFirst({
    where: { conexionDePos: null },
    select: { id: true, name: true, organizationId: true },
  });
  if (!sucursal) throw new Error("No hay una sucursal sin conexion de POS para probar.");
  const tienda = sucursal;

  const otra = await prisma.sucursal.findFirst({
    where: { id: { not: tienda.id }, conexionDePos: null, organizationId: tienda.organizationId },
    select: { id: true, name: true, organizationId: true },
  });

  console.log(`Sucursal de prueba: ${tienda.name}`);

  async function conectar(tx: Tx, donde = tienda, activa = true) {
    const conexion = await tx.posConexion.create({
      data: {
        organizationId: donde.organizationId,
        sucursalId: donde.id,
        token: nuevoToken(),
        activa,
      },
      select: { id: true, token: true },
    });
    creados.conexiones.push(conexion.id);
    return conexion;
  }

  // ----------------------------------------------------------------------------------------
  console.log("\nLa llave se lee del encabezado");
  ok(
    tokenDeLaPeticion(new Headers({ "x-api-key": "abc" })) === "abc",
    "x-api-key",
  );
  ok(
    tokenDeLaPeticion(new Headers({ authorization: "Bearer abc" })) === "abc",
    "Authorization: Bearer",
  );
  ok(
    tokenDeLaPeticion(new Headers({ authorization: "abc" })) === "abc",
    "Authorization pelado, por si el POS no pone Bearer",
  );
  ok(tokenDeLaPeticion(new Headers()) === null, "sin encabezado, nada");
  ok(
    tokenDeLaPeticion(new Headers({ "x-api-key": "  abc  " })) === "abc",
    "le quita los espacios de los lados",
  );
  ok(nuevoToken() !== nuevoToken(), "cada llave que se genera es distinta");

  // ----------------------------------------------------------------------------------------
  await enTransaccion("Sin llave no entra", async (tx) => {
    const r = await recibirEnvio(tx, null, envioDeEjemplo());
    ok(r.ok === false && r.estado === 401, `la rechaza con 401 (${JSON.stringify(r)})`);
    const cuantos = await tx.posEnvio.count({ where: { sucursalId: tienda.id } });
    ok(cuantos === 0, "y no guardo nada");
  });

  // ----------------------------------------------------------------------------------------
  await enTransaccion("Una llave inventada no entra", async (tx) => {
    await conectar(tx);
    const r = await recibirEnvio(tx, "fondo_pos_lallavequeyoquiera", envioDeEjemplo());
    ok(r.ok === false && r.estado === 401, `la rechaza con 401 (${JSON.stringify(r)})`);
  });

  // ----------------------------------------------------------------------------------------
  await enTransaccion("Una llave apagada no entra", async (tx) => {
    const conexion = await conectar(tx, tienda, false);
    const r = await recibirEnvio(tx, conexion.token, envioDeEjemplo());
    ok(r.ok === false && r.estado === 401, `la rechaza con 401 (${JSON.stringify(r)})`);
    ok(
      r.ok === false && r.mensaje === "Llave no valida.",
      "y no dice si fue por apagada o por inexistente",
    );
  });

  // ----------------------------------------------------------------------------------------
  await enTransaccion("Con la llave buena guarda el envio", async (tx) => {
    const conexion = await conectar(tx);
    const cuerpo = envioDeEjemplo();

    const r = await recibirEnvio(tx, conexion.token, cuerpo);
    ok(r.ok === true, `lo acepta (${JSON.stringify(r)})`);
    if (r.ok) creados.envios.push(r.envioId);
    ok(r.ok === true && r.ventas === 1, "cuenta 1 venta");

    const envio = await tx.posEnvio.findFirst({
      where: { sucursalId: tienda.id },
      select: { cuerpo: true, ventas: true, estado: true, organizationId: true },
    });
    ok(envio?.estado === "RECIBIDO", "queda en RECIBIDO, todavia sin procesar");
    ok(envio?.organizationId === tienda.organizationId, "con la organizacion de la sucursal");
    // Postgres reacomoda las llaves al guardar jsonb, asi que se compara el contenido, no el
    // texto. Lo que importa es que no se pierda ni cambie ningun valor.
    ok(
      mismoJson(envio?.cuerpo, cuerpo),
      "y el cuerpo quedo guardado completo, sin perder ni cambiar un valor",
    );

    const despues = await tx.posConexion.findUnique({
      where: { id: conexion.id },
      select: { ultimoEnvioEn: true, idEmpresa: true },
    });
    ok(despues?.ultimoEnvioEn !== null, "se anoto cuando llego");
    ok(despues?.idEmpresa === "SR11.0L05MX08394", `se grabo la caja (${despues?.idEmpresa})`);
  });

  // ----------------------------------------------------------------------------------------
  await enTransaccion("La caja grabada no se pisa sola", async (tx) => {
    const conexion = await conectar(tx);
    await recibirEnvio(tx, conexion.token, envioDeEjemplo("SR11.PRIMERA"));
    await recibirEnvio(tx, conexion.token, envioDeEjemplo("SR11.OTRA"));

    const despues = await tx.posConexion.findUnique({
      where: { id: conexion.id },
      select: { idEmpresa: true },
    });
    ok(
      despues?.idEmpresa === "SR11.PRIMERA",
      `se queda la primera para poder notar el cambio (quedo ${despues?.idEmpresa})`,
    );
  });

  // ----------------------------------------------------------------------------------------
  await enTransaccion("Un sobre vacio se guarda y se anota", async (tx) => {
    const conexion = await conectar(tx);
    const r = await recibirEnvio(tx, conexion.token, { IdEmpresa: "SR11.X", Ventas: [] });
    ok(r.ok === true && r.ventas === 0, "lo acepta con 0 ventas");

    const envio = await tx.posEnvio.findFirst({
      where: { sucursalId: tienda.id },
      select: { detalle: true },
    });
    ok(Boolean(envio?.detalle), `y deja dicho que venia vacio ("${envio?.detalle}")`);
  });

  // ----------------------------------------------------------------------------------------
  await enTransaccion("Lo que no es un objeto se rechaza", async (tx) => {
    const conexion = await conectar(tx);
    for (const basura of [null, "hola", 42] as unknown[]) {
      const r = await recibirEnvio(tx, conexion.token, basura);
      ok(
        r.ok === false && r.estado === 400,
        `rechaza ${JSON.stringify(basura)} con 400 (${JSON.stringify(r)})`,
      );
    }
  });

  // ----------------------------------------------------------------------------------------
  await enTransaccion("Un cuerpo sin Ventas no truena", async (tx) => {
    const conexion = await conectar(tx);
    const r = await recibirEnvio(tx, conexion.token, { cualquier: "cosa" });
    ok(r.ok === true && r.ventas === 0, `lo guarda con 0 ventas (${JSON.stringify(r)})`);
  });

  // ----------------------------------------------------------------------------------------
  if (otra) {
    await enTransaccion("Cada llave deja su envio en SU sucursal", async (tx) => {
      const deAlla = await conectar(tx, otra);
      const r = await recibirEnvio(tx, deAlla.token, envioDeEjemplo());
      ok(r.ok === true, "lo acepta");

      const aqui = await tx.posEnvio.count({ where: { sucursalId: tienda.id } });
      const alla = await tx.posEnvio.count({ where: { sucursalId: otra.id } });
      ok(aqui === 0, `no cayo en ${tienda.name}`);
      ok(alla === 1, `cayo en ${otra.name}`);
    });
  }

  // ----------------------------------------------------------------------------------------
  await enTransaccion("Una sucursal no puede tener dos llaves", async (tx) => {
    await conectar(tx);
    let trono = false;
    try {
      await conectar(tx);
    } catch {
      trono = true;
    }
    ok(trono, "la base lo impide");
  });

  // ----------------------------------------------------------------------------------------
  await enTransaccion("Un cuerpo cortado a medias deja evidencia", async (tx) => {
    const conexion = await conectar(tx);
    const cortado = '{"IdEmpresa":"SR11.X","Ventas":[{"Estacion":"CAJ';

    const r = await recibirTextoIlegible(tx, conexion.token, cortado);
    ok(r.ok === false && r.estado === 400, `contesta 400 para que lo reintente (${JSON.stringify(r)})`);

    const envio = await tx.posEnvio.findFirst({
      where: { sucursalId: tienda.id },
      select: { estado: true, cuerpo: true, detalle: true },
    });
    ok(envio?.estado === "ERROR", "pero SI quedo guardado, marcado como error");
    ok(
      (envio?.cuerpo as { __crudo?: string } | null)?.__crudo === cortado,
      "con el texto tal como llego, para poder ver donde se corto",
    );
    ok(Boolean(envio?.detalle), `y con la explicacion ("${envio?.detalle}")`);
  });

  // ----------------------------------------------------------------------------------------
  await enTransaccion("Un cuerpo ilegible sin llave no guarda nada", async (tx) => {
    await conectar(tx);
    const r = await recibirTextoIlegible(tx, "fondo_pos_inventada", "{roto");
    ok(r.ok === false && r.estado === 401, `lo rechaza antes de guardar (${JSON.stringify(r)})`);
    const cuantos = await tx.posEnvio.count({ where: { sucursalId: tienda.id } });
    ok(cuantos === 0, "para que nadie pueda llenar la tabla desde fuera");
  });

  // ----------------------------------------------------------------------------------------
  console.log("\nComprobando que no quedo nada (por id, no por nombre)");
  const [conexiones, envios] = await Promise.all([
    prisma.posConexion.count({ where: { id: { in: creados.conexiones } } }),
    prisma.posEnvio.count({ where: { id: { in: creados.envios } } }),
  ]);
  ok(conexiones === 0, `0 de ${creados.conexiones.length} conexiones sobrevivieron`);
  ok(envios === 0, `0 de ${creados.envios.length} envios sobrevivieron`);

  console.log(fallas === 0 ? "\ntodo bien" : `\n${fallas} fallas`);
  if (fallas > 0) process.exitCode = 1;
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
