"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { hasPermission } from "@/lib/permissions";
import { candadoDeSucursal, diaLegible } from "@/lib/cierres";

export type CierreState = { error?: string; ok?: string };

/**
 * Cerrar y reabrir un periodo.
 *
 * Viven junto al Estado de Resultados y no en Configuracion a proposito: el periodo se cierra
 * cuando se termino de leer el reporte y las cifras ya se dieron por buenas. Mandarlo a otra
 * pantalla haria que se cerrara en frio, sin tener enfrente lo que se esta congelando.
 */
async function quienCierra() {
  const user = await requireSucursalContext();
  if (!hasPermission(user.role, user.permissions, "CLOSE_PERIOD")) {
    throw new Error("Tu usuario no puede cerrar ni reabrir periodos.");
  }
  return user;
}

function leerFecha(valor: FormDataEntryValue | null): Date {
  const texto = String(valor ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(texto)) throw new Error("Indica hasta que dia se cierra.");
  const fecha = new Date(`${texto}T00:00:00.000Z`);
  if (Number.isNaN(fecha.getTime())) throw new Error("Fecha invalida.");
  return fecha;
}

/** Hoy en hora de Mexico, a medianoche UTC, para comparar contra una fecha de dia. */
function hoyUTC(): Date {
  const hoy = new Date().toLocaleDateString("en-CA", { timeZone: "America/Mexico_City" });
  return new Date(`${hoy}T00:00:00.000Z`);
}

export async function cerrarPeriodo(
  _prev: CierreState | undefined,
  formData: FormData,
): Promise<CierreState> {
  try {
    const user = await quienCierra();
    const hasta = leerFecha(formData.get("hasta"));
    const comentario = String(formData.get("comentario") ?? "").trim().slice(0, 300) || null;

    // Cerrar el futuro dejaria la sucursal sin poder capturar lo de hoy, y nadie entenderia por
    // que. Es el unico limite: cerrar hacia atras siempre es legitimo.
    if (hasta.getTime() > hoyUTC().getTime()) {
      return { error: "No se puede cerrar un dia que todavia no llega." };
    }

    const candado = await candadoDeSucursal(user.sucursalId);
    if (candado && hasta.getTime() <= candado.getTime()) {
      return {
        error: `Esta sucursal ya esta cerrada hasta el ${diaLegible(candado)}. Un cierre nuevo tiene que ir mas adelante que ese.`,
      };
    }

    await prisma.cierreDePeriodo.create({
      data: {
        organizationId: user.organizationId,
        sucursalId: user.sucursalId,
        hasta,
        comentario,
        cerradoPorId: user.id,
      },
    });

    revalidatePath("/dashboard");
    return { ok: `Periodo cerrado hasta el ${diaLegible(hasta)}.` };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo cerrar el periodo." };
  }
}

export async function reabrirPeriodo(
  _prev: CierreState | undefined,
  formData: FormData,
): Promise<CierreState> {
  try {
    const user = await quienCierra();
    const motivo = String(formData.get("motivo") ?? "").trim().slice(0, 300);
    // El motivo es obligatorio. Descongelar cifras que ya se leyeron y se discutieron es la
    // clase de cosa que despues nadie recuerda haber hecho; con un renglon escrito, si.
    if (motivo.length < 5) {
      return { error: "Escribe por que se reabre el periodo. Queda guardado con tu nombre." };
    }

    const vigente = await prisma.cierreDePeriodo.findFirst({
      where: { sucursalId: user.sucursalId, reabiertoEn: null },
      orderBy: { hasta: "desc" },
      select: { id: true, hasta: true },
    });
    if (!vigente) return { error: "Esta sucursal no tiene ningun periodo cerrado." };

    await prisma.cierreDePeriodo.update({
      where: { id: vigente.id },
      data: { reabiertoEn: new Date(), reabiertoPorId: user.id, motivo },
    });

    // Reabrir el ultimo cierre no abre todo: si quedaba uno anterior vivo, el candado cae ahi.
    const queda = await candadoDeSucursal(user.sucursalId);

    revalidatePath("/dashboard");
    return {
      ok: queda
        ? `Se reabrio el cierre del ${diaLegible(vigente.hasta)}. La sucursal sigue cerrada hasta el ${diaLegible(queda)}.`
        : `Se reabrio el cierre del ${diaLegible(vigente.hasta)}. La sucursal ya no tiene periodos cerrados.`,
    };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo reabrir el periodo." };
  }
}
