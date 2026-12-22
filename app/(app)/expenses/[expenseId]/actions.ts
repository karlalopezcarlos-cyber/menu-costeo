"use server";

import { revalidatePath } from "next/cache";
import Decimal from "decimal.js";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { cargarPapelDeGasto } from "@/lib/gastos/papel";
import { quitarGastosDeUnPapel } from "@/lib/gastos/borrar";
import { corregirConceptoDeGasto, corregirDatosDelPapel } from "@/lib/gastos/editar";

/**
 * Editar un gasto desde Gastos > Por factura.
 *
 * Aqui solo se lee el formulario y se abre la transaccion: el trabajo vive en lib/gastos/editar
 * para que el gasto y su salida de dinero se muevan juntos y para poder probarlo contra la base.
 *
 * Los errores se DEVUELVEN, no se avientan: en produccion Next borra el mensaje de un error
 * lanzado desde un server action y la pantalla se queda en blanco, y "ese periodo ya esta
 * cerrado" tiene que llegar completo.
 */

export type EstadoDeEdicion = { error?: string };

/** Numero de un campo de texto, o null si lo que llego no es un numero. */
function aDecimal(crudo: unknown): Decimal | null {
  const texto = String(crudo ?? "").trim();
  if (!texto) return null;
  try {
    const n = new Decimal(texto);
    return n.isFinite() ? n : null;
  } catch {
    return null;
  }
}

function refrescar(expenseId: string) {
  revalidatePath("/expenses");
  revalidatePath(`/expenses/${expenseId}`);
  revalidatePath("/dashboard");
  revalidatePath("/accounts");
  revalidatePath("/payments");
}

/** Fecha, proveedor y folio: aplican a todos los conceptos del papel. */
export async function actualizarPapelDeGasto(
  _prev: EstadoDeEdicion | undefined,
  formData: FormData,
): Promise<EstadoDeEdicion> {
  const expenseId = String(formData.get("expenseId") ?? "").trim();
  try {
    const user = await requireSucursalContext();

    const fechaRaw = String(formData.get("date") ?? "").trim();
    if (!fechaRaw) return { error: "Captura la fecha del gasto." };

    const resultado = await prisma.$transaction((tx) =>
      corregirDatosDelPapel(
        tx,
        { organizationId: user.organizationId, sucursalId: user.sucursalId, userId: user.id },
        {
          expenseId,
          date: new Date(`${fechaRaw}T00:00:00.000Z`),
          supplierId: String(formData.get("supplierId") ?? "").trim() || null,
          invoiceFolio: String(formData.get("invoiceFolio") ?? "").trim().slice(0, 60) || null,
        },
      ),
    );
    if (resultado.error) return { error: resultado.error };
    if (resultado.sinCambios) return {};
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo guardar el gasto." };
  }

  refrescar(expenseId);
  return {};
}

/** Un concepto del papel: que se pago, de que tipo, cuanto y con cuanto IVA. */
export async function actualizarConceptoDeGasto(
  _prev: EstadoDeEdicion | undefined,
  formData: FormData,
): Promise<EstadoDeEdicion> {
  const expenseId = String(formData.get("expenseId") ?? "").trim();
  try {
    const user = await requireSucursalContext();

    const amount = aDecimal(formData.get("amount"));
    if (!amount) return { error: "El monto debe ser un numero." };
    // Vacio quiere decir cero: si alguien borro el numero, ese gasto no causa IVA.
    const ivaRaw = String(formData.get("ivaRate") ?? "").trim();
    const ivaRate = ivaRaw === "" ? new Decimal(0) : aDecimal(ivaRaw);
    if (!ivaRate) return { error: "El IVA debe ser un numero." };

    const resultado = await prisma.$transaction((tx) =>
      corregirConceptoDeGasto(
        tx,
        { organizationId: user.organizationId, sucursalId: user.sucursalId, userId: user.id },
        {
          expenseId,
          productId: String(formData.get("productId") ?? "").trim() || null,
          categoryId: String(formData.get("categoryId") ?? "").trim() || null,
          amount,
          ivaRate,
          comment: String(formData.get("comment") ?? "").trim() || null,
        },
      ),
    );
    if (resultado.error) return { error: resultado.error };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo guardar el concepto." };
  }

  refrescar(expenseId);
  return {};
}

/**
 * Quita un concepto del papel sin tocar los demas.
 *
 * Usa la misma funcion que los otros dos botones de borrar, para que las razones por las que un
 * gasto no se puede quitar vivan en un solo lugar. Avisa si era el ultimo, porque entonces el
 * papel desaparece y la pantalla se quedaria viendo algo que ya no existe.
 */
export async function borrarConceptoDeGasto(
  expenseId: string,
): Promise<{ error?: string; papelVacio?: boolean }> {
  const user = await requireSucursalContext();

  const papel = await cargarPapelDeGasto(user.sucursalId, expenseId);
  if (!papel) return { error: "Ese gasto ya no existe o no es de esta sucursal." };
  const eraElUltimo = papel.conceptos.length <= 1;

  const resultado = await prisma.$transaction((tx) =>
    quitarGastosDeUnPapel(
      tx,
      { organizationId: user.organizationId, sucursalId: user.sucursalId, userId: user.id },
      [expenseId],
    ),
  );
  if (resultado.error) return { error: resultado.error };

  refrescar(expenseId);
  return { papelVacio: eraElUltimo };
}
