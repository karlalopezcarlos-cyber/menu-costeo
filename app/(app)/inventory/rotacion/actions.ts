"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";

/**
 * Los tres numeros que configuran la cobertura, en tres niveles.
 *
 * Se guardan desde la propia pantalla de Rotacion y no desde Configuracion a proposito: el
 * numero se cambia viendo lo que provoca. Ver "18 dias de cobertura contra un objetivo de 7" y
 * poder corregir el 7 ahi mismo es lo que hace que alguien lo corrija.
 */

type Campo = "diasObjetivo" | "diasReposicion" | "diasSeguridad";

const CAMPOS: Campo[] = ["diasObjetivo", "diasReposicion", "diasSeguridad"];

function leerCampo(formData: FormData): Campo {
  const campo = String(formData.get("campo") ?? "");
  if (!CAMPOS.includes(campo as Campo)) throw new Error("Campo no valido.");
  return campo as Campo;
}

/**
 * El valor capturado, o null para heredar del nivel de arriba.
 *
 * Vacio NO es cero: vacio es "lo que diga mi categoria" y cero es "cero dias de cobertura".
 * Confundirlos pondria en riesgo de faltante a todo lo que alguien dejo en blanco.
 */
function leerValor(formData: FormData, permiteHeredar: boolean): number | null {
  const crudo = String(formData.get("valor") ?? "").trim();
  if (!crudo) {
    if (!permiteHeredar) throw new Error("El negocio necesita un valor; no hay de quien heredarlo.");
    return null;
  }
  const valor = Number(crudo);
  if (!Number.isInteger(valor) || valor < 0) throw new Error("Son dias completos, de 0 en adelante.");
  if (valor > 3650) throw new Error("Diez años de cobertura no es un objetivo, es un error de dedo.");
  return valor;
}

export async function guardarDiasDelNegocio(formData: FormData): Promise<void> {
  const user = await requireSucursalContext();
  const campo = leerCampo(formData);
  const valor = leerValor(formData, false);

  await prisma.organization.update({
    where: { id: user.organizationId },
    data: { [campo]: valor },
  });
  revalidatePath("/inventory/rotacion");
}

export async function guardarDiasDeCategoria(formData: FormData): Promise<void> {
  const user = await requireSucursalContext();
  const campo = leerCampo(formData);
  const valor = leerValor(formData, true);
  const categoryId = String(formData.get("categoryId") ?? "");

  // El where lleva la organizacion: un id tecleado en el formulario no puede alcanzar la
  // categoria de otro negocio.
  const { count } = await prisma.productCategory.updateMany({
    where: { id: categoryId, organizationId: user.organizationId },
    data: { [campo]: valor },
  });
  if (count === 0) throw new Error("Esa categoria no es de este negocio.");
  revalidatePath("/inventory/rotacion");
}

export async function guardarDiasDeProducto(formData: FormData): Promise<void> {
  const user = await requireSucursalContext();
  const campo = leerCampo(formData);
  const valor = leerValor(formData, true);
  const productId = String(formData.get("productId") ?? "");

  const { count } = await prisma.product.updateMany({
    where: { id: productId, organizationId: user.organizationId },
    data: { [campo]: valor },
  });
  if (count === 0) throw new Error("Ese producto no es de este negocio.");
  revalidatePath("/inventory/rotacion");
}
