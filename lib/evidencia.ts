/**
 * El papel con que llego un documento: el PDF, o la foto de la nota.
 *
 * Lo usan Bonificaciones y Notas de credito. Vive aqui arriba y no dentro de uno de los dos
 * porque no tiene nada propio de ninguno: lee un archivo adjunto y dice si sirve. Nacio en
 * Bonificaciones; cuando Notas de credito necesito exactamente lo mismo, se movio en vez de
 * copiarse, para que el tope de 4.5 MB y la lista de tipos aceptados no se separen.
 *
 * Se guarda en la base y no en un bucket aparte porque es lo que el proyecto ya hace con el
 * documento de una compra (ver PurchaseDocument), y meter un almacenamiento nuevo para esto
 * seria otra pieza que mantener y otra cuenta que pagar. El tope de 4.5 MB no es un capricho:
 * es el limite del cuerpo de una server action en Next, asi que un archivo mas grande no llega
 * ni al servidor, y es mejor decirlo aqui que dejar que falle con un error del framework.
 *
 * Se acepta PDF y foto. El PDF es lo que pidio el cliente --el proveedor manda el papel
 * escaneado-- y la foto se deja porque es lo que de verdad va a llegar desde el telefono de
 * quien recibe la mercancia.
 */

export type EvidenciaNueva = {
  mimeType: string;
  nombre: string | null;
  contenido: Uint8Array<ArrayBuffer>;
};

export const MAX_BYTES = 4.5 * 1024 * 1024;

/** Lo que el navegador manda y aqui se acepta. La llave es el tipo que dice el navegador. */
const MIMES: Record<string, string> = {
  "application/pdf": "application/pdf",
  "image/jpeg": "image/jpeg",
  "image/png": "image/png",
  "image/webp": "image/webp",
  "image/heic": "image/heic",
};

/** Lo que se le dice al input para que el telefono ofrezca la camara y la galeria. */
export const ACEPTA = ".pdf,application/pdf,image/*";

/**
 * Lee el archivo adjunto, o dice por que no se puede.
 *
 * Devuelve el error en vez de tronar, como el resto del proyecto (ver AvisoDeError): quien
 * captura tiene que poder leer que le falta y arreglarlo sin perder lo que ya escribio.
 * `null` sin error quiere decir que no venia archivo, que es legitimo: la evidencia es opcional.
 */
export async function leerEvidencia(
  archivo: unknown,
): Promise<{ error?: string; evidencia?: EvidenciaNueva | null }> {
  if (!(archivo instanceof File) || archivo.size === 0) return { evidencia: null };

  if (archivo.size > MAX_BYTES) {
    return {
      error:
        "El archivo pesa mas de 4.5 MB y no alcanza a subir. Si es una foto, mandala desde el " +
        "telefono: la encoge sola. Si es un PDF escaneado, vuelve a escanearlo en blanco y negro.",
    };
  }

  // El tipo lo pone el navegador y para un PDF a veces llega vacio o raro, asi que se mira
  // tambien la extension antes de rendirse.
  const porTipo = MIMES[archivo.type];
  const esPdfPorNombre = archivo.name.toLowerCase().endsWith(".pdf");
  const mimeType = porTipo ?? (esPdfPorNombre ? "application/pdf" : null);
  if (!mimeType) {
    return { error: "Ese archivo no se puede guardar como evidencia. Sube un PDF o una foto." };
  }

  let contenido: Uint8Array<ArrayBuffer>;
  try {
    contenido = new Uint8Array(await archivo.arrayBuffer());
  } catch {
    return { error: "No se pudo leer el archivo. Vuelve a elegirlo." };
  }

  return {
    evidencia: {
      mimeType,
      nombre: archivo.name ? archivo.name.slice(0, 200) : null,
      contenido,
    },
  };
}
