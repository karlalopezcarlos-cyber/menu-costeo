import type { LecturaAjena } from "@/lib/chat/conversaciones";

/**
 * El renglon de "Visto" que va debajo de lo ultimo que escribi.
 *
 * Vive aparte y no dentro de una pantalla porque FondoChat se pinta en DOS lados --el panel que
 * se desliza y la pantalla completa-- y cada uno trae su propio globo de mensaje. Escrito dos
 * veces, el dia que uno diga "Visto" y el otro "Sin leer" nadie sabria cual creerle, que es
 * justo el problema que este renglon viene a resolver.
 *
 * Es puro: no toca base de datos ni React, asi que se puede probar solo.
 */

export type Globito = {
  mio: boolean;
  cuando: Date;
  borrado: boolean;
};

function hora(fecha: Date): string {
  return new Date(fecha).toLocaleString("es-MX", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * Que decir, o null cuando no hay nada que decir.
 *
 * Devuelve null si todavia no he escrito nada: "Visto" habla de MIS mensajes, y debajo de los
 * del otro no significa nada.
 *
 * En el grupo dice "Visto por 3" y nunca "3 de 5". Pertenecer al grupo se calcula --es quien
 * trabaja hoy en la sucursal-- y la fila donde se guarda hasta donde leyo cada quien no nace
 * hasta que lo abre por primera vez, asi que el total de los que PODRIAN haberlo leido no es un
 * numero que se pueda afirmar. Un denominador inventado miente mas que no poner ninguno.
 */
export function recadoDeVisto(
  mensajes: Globito[],
  lecturas: LecturaAjena[],
  esGrupo: boolean,
): string | null {
  let ultimoMio: Date | null = null;
  for (const m of mensajes) {
    if (!m.mio || m.borrado) continue;
    const cuando = new Date(m.cuando);
    if (!ultimoMio || cuando > ultimoMio) ultimoMio = cuando;
  }
  if (!ultimoMio) return null;

  const loLeyeron = lecturas.filter((l) => new Date(l.hasta) >= ultimoMio);

  if (esGrupo) {
    return loLeyeron.length > 0 ? `Visto por ${loLeyeron.length}` : "Sin leer";
  }

  if (loLeyeron.length > 0) return `Visto ${hora(loLeyeron[0].hasta)}`;

  // No lo ha leido. Lo util no es decirselo, es decir desde cuando no se asoma: ese dato es la
  // diferencia entre "el sistema falla" y "esta persona no ha entrado". De ahi salio esto.
  const ultimaVez = lecturas[0];
  return ultimaVez
    ? `Sin leer · no abre esta conversacion desde el ${hora(ultimaVez.hasta)}`
    : "Sin leer · nunca ha abierto esta conversacion";
}
