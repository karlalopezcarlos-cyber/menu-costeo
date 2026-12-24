import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { recibirEnvio, recibirTextoIlegible, tokenDeLaPeticion } from "@/lib/pos/recepcion";

/**
 * Donde el punto de venta deja sus ventas.
 *
 * Esta es la unica puerta de Fondo que se abre sin sesion, asi que todo lo que decide esta en
 * la llave del encabezado: identifica la sucursal y no permite nada mas que dejar ventas ahi.
 *
 * OJO con la direccion que se configura en el POS: tiene que llevar el "www". El middleware
 * manda fondomx.com a www.fondomx.com con un 308 --que conserva el metodo y el cuerpo-- pero
 * no todos los clientes HTTP siguen un redireccionamiento en POST, y el de Soft Restaurant es
 * viejo. Apuntarlo al nombre pelado es pedir que falle en silencio.
 */
export async function POST(request: Request) {
  const token = tokenDeLaPeticion(request.headers);

  // Se lee como texto y se parsea aqui, no con request.json(): asi, cuando no es JSON, todavia
  // tenemos el texto para guardarlo como evidencia en vez de contestar 400 a ciegas.
  let texto: string;
  try {
    texto = await request.text();
  } catch {
    return NextResponse.json({ ok: false, error: "No se pudo leer el cuerpo." }, { status: 400 });
  }

  let cuerpo: unknown;
  let ilegible = false;
  try {
    cuerpo = JSON.parse(texto);
  } catch {
    ilegible = true;
  }

  let resultado;
  try {
    resultado = ilegible
      ? await recibirTextoIlegible(prisma, token, texto)
      : await recibirEnvio(prisma, token, cuerpo);
  } catch (error) {
    console.error("POST /api/pos/ventas:", error);
    // 500 a proposito: no se guardo, asi que SI queremos que el POS lo vuelva a mandar.
    return NextResponse.json({ ok: false, error: "No se pudo guardar el envio." }, { status: 500 });
  }

  if (!resultado.ok) {
    return NextResponse.json({ ok: false, error: resultado.mensaje }, { status: resultado.estado });
  }

  // Se contesta en cuanto esta guardado. El manual de Soft Restaurant no define que respuesta
  // espera para dar una venta por entregada, asi que se manda lo mas convencional que hay --200
  // con un JSON que dice que si-- y se ajusta con la primera prueba real contra una caja.
  return NextResponse.json({ ok: true, recibidas: resultado.ventas, envio: resultado.envioId });
}

/**
 * Para probar la direccion desde el navegador antes de configurarla en la caja.
 *
 * No revela nada: contesta igual con llave y sin ella. Sirve para distinguir "la direccion esta
 * mal escrita" de "la direccion esta bien y algo mas falla", que es la primera pregunta cuando
 * una integracion no llega.
 */
/**
 * Para poder abrir la direccion en un navegador y ver que existe.
 *
 * Contesta 405 y ok:false a proposito, aunque sea incomodo de leer. Si el POS quedara
 * configurado con GET en vez de POST mandaria una peticion sin cuerpo, y un 200 diciendo
 * "ok" le haria dar esas ventas por entregadas: no las reintentaria y se perderian sin que
 * nadie se enterara. Un error las deja pendientes y lo deja anotado en su bitacora.
 */
export function GET() {
  return NextResponse.json(
    {
      ok: false,
      servicio: "Fondo — recepcion de ventas de punto de venta",
      error: "Esta direccion existe, pero solo recibe POST.",
      comoSeUsa: "POST con el JSON de Ventas-ERP y la llave en el encabezado x-api-key.",
    },
    { status: 405, headers: { Allow: "POST" } },
  );
}
