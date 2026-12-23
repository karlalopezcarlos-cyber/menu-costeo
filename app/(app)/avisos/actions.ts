"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import {
  corregirAviso,
  darsePorEnterado,
  marcarVistos,
  publicarAviso,
  regresarAvisoAlTablero,
  retirarAviso,
  type Quien,
} from "@/lib/avisos/publicar";

/**
 * Las acciones del tablero: delgadas a proposito.
 *
 * Aqui solo se lee el formulario, se abre la transaccion y se refresca la pantalla. Toda la
 * decision --quien puede, que es valido, que se escribe-- vive en lib/avisos/publicar.ts, que
 * recibe la transaccion desde fuera y por eso se puede probar contra la base de verdad.
 */

async function quienSoy(): Promise<Quien> {
  const user = await requireSucursalContext();
  return {
    organizationId: user.organizationId,
    sucursalId: user.sucursalId,
    userId: user.id,
    role: user.role,
    permissions: user.permissions ?? [],
  };
}

function refrescar() {
  revalidatePath("/avisos");
  // El megafono del encabezado vive en el layout, asi que su numero se recalcula con cualquier
  // pantalla; se refresca la raiz para que no haya que recargar a mano.
  revalidatePath("/", "layout");
}

const texto = (fd: FormData, campo: string) => String(fd.get(campo) ?? "");

export async function publicar(_previo: unknown, formData: FormData) {
  const quien = await quienSoy();
  const resultado = await prisma.$transaction((tx) =>
    publicarAviso(tx, quien, { titulo: texto(formData, "titulo"), cuerpo: texto(formData, "cuerpo") }),
  );
  if (resultado.error) return { error: resultado.error };
  refrescar();
  return { ok: true as const };
}

export async function corregir(_previo: unknown, formData: FormData) {
  const quien = await quienSoy();
  const resultado = await prisma.$transaction((tx) =>
    corregirAviso(tx, quien, {
      id: texto(formData, "id"),
      titulo: texto(formData, "titulo"),
      cuerpo: texto(formData, "cuerpo"),
    }),
  );
  if (resultado.error) return { error: resultado.error };
  refrescar();
  return { ok: true as const };
}

export async function retirar(formData: FormData) {
  const quien = await quienSoy();
  const resultado = await prisma.$transaction((tx) =>
    retirarAviso(tx, quien, texto(formData, "id")),
  );
  if (resultado.error) return { error: resultado.error };
  refrescar();
  return { ok: true as const };
}

export async function regresar(formData: FormData) {
  const quien = await quienSoy();
  const resultado = await prisma.$transaction((tx) =>
    regresarAvisoAlTablero(tx, quien, texto(formData, "id")),
  );
  if (resultado.error) return { error: resultado.error };
  refrescar();
  return { ok: true as const };
}

export async function enterado(formData: FormData) {
  const quien = await quienSoy();
  const resultado = await prisma.$transaction((tx) =>
    darsePorEnterado(tx, quien, texto(formData, "id")),
  );
  if (resultado.error) return { error: resultado.error };
  refrescar();
  return { ok: true as const };
}

/**
 * El visto, que lo manda la pantalla sola despues de pintar.
 *
 * No se escribe mientras se arma la pagina a proposito: una pantalla que escribe al pintarse
 * deja de poder guardarse en cache y, peor, marcaria como visto un aviso que nadie alcanzo a
 * ver porque la pestana se cerro antes. Asi el visto significa lo que dice.
 */
export async function verVistos(ids: string[]) {
  const quien = await quienSoy();
  const { marcados } = await prisma.$transaction((tx) => marcarVistos(tx, quien, ids));
  // Solo se refresca si de verdad cambio algo: si no, cada visita al tablero repintaria el
  // encabezado de balde.
  if (marcados > 0) refrescar();
  return { marcados };
}
