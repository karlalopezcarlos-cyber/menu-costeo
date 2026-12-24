import { randomBytes } from "node:crypto";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";

export type Cliente = Prisma.TransactionClient | typeof prisma;

/**
 * Recibir las ventas que el punto de venta manda solo.
 *
 * Soft Restaurant 11 trae un modulo que, cada cierto numero de minutos, le hace POST a una
 * direccion con las ventas que todavia no ha logrado entregar. Si el POST falla, las deja
 * pendientes y lo vuelve a intentar. Eso ultimo manda el diseno de todo este archivo:
 *
 * - **Guardar primero, entender despues.** El cuerpo se graba crudo apenas llega. Es un
 *   sistema ajeno cuyo formato no controlamos; si manana cambia un campo o lo leemos mal, el
 *   dato original sigue aqui y se vuelve a procesar. Fallar al interpretar no puede costar una
 *   venta.
 * - **Contestar 200 en cuanto esta guardado.** Mientras no contestemos, el POS tiene una caja
 *   esperando. Y si contestamos error por algo que ya guardamos, el POS reenviaria lo mismo
 *   para siempre.
 * - **Contestar error solo cuando de verdad no se guardo**, que es justo cuando si queremos
 *   que lo reintente.
 */

/** Una venta tal como la manda Soft Restaurant. Todo opcional: no controlamos quien escribe. */
export type VentaCruda = {
  Estacion?: unknown;
  Almacen?: unknown;
  FechaVenta?: unknown;
  NumeroOrden?: unknown;
  IdCliente?: unknown;
  IdUsuario?: unknown;
  Total?: unknown;
  Area?: unknown;
  Conceptos?: unknown;
  Pagos?: unknown;
};

export type EnvioCrudo = {
  IdEmpresa?: unknown;
  Ventas?: unknown;
};

export type Resultado =
  | { ok: true; envioId: string; ventas: number }
  | { ok: false; estado: number; mensaje: string };

/** Lo mas largo que se guarda de un cuerpo ilegible. Sobra para ver donde se corto. */
export const TOPE_DE_CRUDO = 50_000;

/**
 * La llave que se le dicta a quien configura la caja.
 *
 * Con prefijo para que se reconozca de un vistazo en una captura de pantalla o en un correo, y
 * sin los caracteres que se confunden al dictarla por telefono.
 */
export function nuevoToken(): string {
  return `fondo_pos_${randomBytes(24).toString("base64url")}`;
}

/** El encabezado donde viene la llave. Se aceptan los dos nombres usuales. */
export function tokenDeLaPeticion(headers: Headers): string | null {
  const apiKey = headers.get("x-api-key");
  if (apiKey?.trim()) return apiKey.trim();

  const auth = headers.get("authorization");
  if (!auth) return null;
  const bearer = /^Bearer\s+(.+)$/i.exec(auth.trim());
  if (bearer) return bearer[1].trim();
  return auth.trim() || null;
}

/** Cuantas ventas trae el sobre, sin interpretarlas. */
function cuantasVentas(cuerpo: unknown): number {
  if (!cuerpo || typeof cuerpo !== "object") return 0;
  const ventas = (cuerpo as EnvioCrudo).Ventas;
  return Array.isArray(ventas) ? ventas.length : 0;
}

/** El IdEmpresa, si viene y es texto. */
function idEmpresaDe(cuerpo: unknown): string | null {
  if (!cuerpo || typeof cuerpo !== "object") return null;
  const valor = (cuerpo as EnvioCrudo).IdEmpresa;
  return typeof valor === "string" && valor.trim() ? valor.trim().slice(0, 100) : null;
}

/**
 * Guarda un envio del punto de venta.
 *
 * Recibe el cuerpo ya parseado y el cliente de base de datos desde fuera, para poder probarse
 * contra la base de verdad y deshacerse.
 */
export async function recibirEnvio(
  cliente: Cliente,
  token: string | null,
  cuerpo: unknown,
): Promise<Resultado> {
  if (!token) {
    return { ok: false, estado: 401, mensaje: "Falta el encabezado con la llave." };
  }

  const conexion = await cliente.posConexion.findUnique({
    where: { token },
    select: { id: true, organizationId: true, sucursalId: true, activa: true, idEmpresa: true },
  });
  // Mismo mensaje para llave inexistente y llave apagada: a quien esta probando llaves no se
  // le dice cual de las dos cosas acerto.
  if (!conexion || !conexion.activa) {
    return { ok: false, estado: 401, mensaje: "Llave no valida." };
  }

  if (cuerpo === null || typeof cuerpo !== "object") {
    return { ok: false, estado: 400, mensaje: "El cuerpo no es un objeto JSON." };
  }

  const ventas = cuantasVentas(cuerpo);
  const idEmpresa = idEmpresaDe(cuerpo);

  const envio = await cliente.posEnvio.create({
    data: {
      organizationId: conexion.organizationId,
      sucursalId: conexion.sucursalId,
      conexionId: conexion.id,
      cuerpo: cuerpo as Prisma.InputJsonValue,
      ventas,
      estado: "RECIBIDO",
      // Que el sobre venga vacio no es un error --el POS puede mandar y no tener nada
      // pendiente-- pero si se anota, porque un dia entero de sobres vacios SI es un sintoma.
      detalle: ventas === 0 ? "El envio no traia ventas." : null,
    },
    select: { id: true },
  });

  await cliente.posConexion.update({
    where: { id: conexion.id },
    data: {
      ultimoEnvioEn: new Date(),
      // El primer IdEmpresa que llega se graba; despues ya no se pisa, para que un cambio se
      // pueda notar en vez de desaparecer.
      ...(conexion.idEmpresa === null && idEmpresa ? { idEmpresa } : {}),
    },
  });

  return { ok: true, envioId: envio.id, ventas };
}

/**
 * Un cuerpo que ni siquiera es JSON.
 *
 * Pasa cuando la transmision se corta a medias, y es justo el caso donde hace mas falta la
 * evidencia: sin esto se contestaria 400 y no quedaria ni rastro de que llego algo ni de por
 * donde se rompio. Se guarda el texto como vino, marcado ERROR, y se contesta 400 igual para
 * que el POS lo deje pendiente y lo reintente.
 *
 * Si la llave no sirve no se guarda nada: si no, cualquiera podria llenar la tabla desde fuera.
 */
export async function recibirTextoIlegible(
  cliente: Cliente,
  token: string | null,
  texto: string,
): Promise<Resultado> {
  if (!token) return { ok: false, estado: 401, mensaje: "Falta el encabezado con la llave." };

  const conexion = await cliente.posConexion.findUnique({
    where: { token },
    select: { id: true, organizationId: true, sucursalId: true, activa: true },
  });
  if (!conexion || !conexion.activa) {
    return { ok: false, estado: 401, mensaje: "Llave no valida." };
  }

  await cliente.posEnvio.create({
    data: {
      organizationId: conexion.organizationId,
      sucursalId: conexion.sucursalId,
      conexionId: conexion.id,
      // Envuelto en un objeto porque la columna es JSON: el texto crudo va adentro, intacto.
      cuerpo: { __crudo: texto.slice(0, TOPE_DE_CRUDO), __largo: texto.length },
      ventas: 0,
      estado: "ERROR",
      detalle: "Lo que llego no es JSON valido. El texto quedo guardado para poder mirarlo.",
    },
  });

  await cliente.posConexion.update({
    where: { id: conexion.id },
    data: { ultimoEnvioEn: new Date() },
  });

  return { ok: false, estado: 400, mensaje: "El cuerpo no es JSON valido." };
}
