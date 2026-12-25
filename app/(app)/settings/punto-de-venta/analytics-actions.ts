"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { cifrar, descifrar } from "@/lib/analytics/cifrado";
import { entrar, listarEmpresas } from "@/lib/analytics/portal";
import { bajarDias } from "@/lib/analytics/descargar";
import { cargarDescarga } from "@/lib/analytics/cargar";
import { refrescarHoySiHaceFalta } from "@/lib/analytics/consolidar";
import { todayAsUtcDate, todayDateInputValue } from "@/lib/date-inputs";

export type EstadoAnalytics = { error?: string; aviso?: string };

/**
 * Guarda la cuenta de Soft Restaurant Admin.
 *
 * Se entra al portal ANTES de guardar nada. Una contrasena que no sirve guardada en silencio es
 * peor que no tener conexion: todo se ve bien en pantalla y las ventas nunca llegan. Si no se
 * puede entrar, no se guarda y se dice por que.
 *
 * De paso se trae la lista de empresas de esa cuenta, para que asignar cada sucursal sea elegir
 * de una lista y no teclear un numero a mano.
 */
export async function guardarConexionAnalytics(
  _previo: EstadoAnalytics,
  formData: FormData,
): Promise<EstadoAnalytics> {
  const user = await requireSucursalContext();
  if (user.role !== "OWNER") return { error: "Solo el dueno de la cuenta puede hacer esto." };

  const correo = String(formData.get("correo") ?? "").trim();
  const clave = String(formData.get("clave") ?? "");
  if (!correo) return { error: "Falta el correo." };
  if (!clave) return { error: "Falta la contrasena." };

  let empresas: { idEmpresa: string; nombre: string }[];
  try {
    const sesion = await entrar(correo, clave);
    empresas = await listarEmpresas(sesion);
  } catch (e) {
    return { error: e instanceof Error ? e.message : "No se pudo entrar a Soft Restaurant." };
  }

  if (empresas.length === 0) {
    return { error: "Se entro, pero esa cuenta no tiene ninguna empresa a la vista." };
  }

  await prisma.analyticsConexion.upsert({
    where: { organizationId: user.organizationId },
    create: {
      organizationId: user.organizationId,
      correo,
      claveCifrada: cifrar(clave),
      createdByUserId: user.id,
      ultimaEntradaEn: new Date(),
    },
    update: {
      correo,
      claveCifrada: cifrar(clave),
      activa: true,
      ultimaEntradaEn: new Date(),
      ultimoError: null,
    },
  });

  revalidatePath("/settings/punto-de-venta");
  return {
    aviso: `Conectado. Esa cuenta ve ${empresas.length} ${
      empresas.length === 1 ? "empresa" : "empresas"
    }: ${empresas.map((e) => e.nombre).join(", ")}.`,
  };
}

/** Las empresas que la cuenta puede ver, preguntadas al portal en el momento. */
export async function empresasDisponibles(): Promise<{
  empresas?: { idEmpresa: string; nombre: string }[];
  error?: string;
}> {
  const user = await requireSucursalContext();
  if (user.role !== "OWNER") return { error: "Solo el dueno de la cuenta puede hacer esto." };

  const conexion = await prisma.analyticsConexion.findUnique({
    where: { organizationId: user.organizationId },
    select: { correo: true, claveCifrada: true },
  });
  if (!conexion) return { error: "Todavia no hay conexion con Soft Restaurant Admin." };

  try {
    const sesion = await entrar(conexion.correo, descifrar(conexion.claveCifrada));
    return { empresas: await listarEmpresas(sesion) };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "No se pudo preguntar al portal." };
  }
}

/**
 * Dice que empresa de Analytics es esta sucursal.
 *
 * Es la pieza que evita el peor error posible: que las ventas de una sucursal entren en otra.
 * Por eso una empresa no se puede asignar a dos sucursales --lo impide la base-- y aqui se
 * contesta con un mensaje que se entienda en vez de dejar tronar el error de Postgres.
 */
export async function asignarEmpresa(
  _previo: EstadoAnalytics,
  formData: FormData,
): Promise<EstadoAnalytics> {
  const user = await requireSucursalContext();
  if (user.role !== "OWNER") return { error: "Solo el dueno de la cuenta puede hacer esto." };

  const elegida = String(formData.get("empresa") ?? "").trim();
  if (!elegida) return { error: "Elige la empresa que corresponde a esta sucursal." };

  // Viene como "8640|THUNDER WINGS": el numero es lo que entiende el portal y el nombre sirve
  // para poder cotejar a simple vista que no se eligio la sucursal equivocada.
  const corte = elegida.indexOf("|");
  const idEmpresa = corte > 0 ? elegida.slice(0, corte) : elegida;
  const nombreAlla = corte > 0 ? elegida.slice(corte + 1) : elegida;

  const conexion = await prisma.analyticsConexion.findUnique({
    where: { organizationId: user.organizationId },
    select: { id: true },
  });
  if (!conexion) return { error: "Todavia no hay conexion con Soft Restaurant Admin." };

  const ocupada = await prisma.analyticsEmpresa.findUnique({
    where: { conexionId_idEmpresa: { conexionId: conexion.id, idEmpresa } },
    select: { sucursalId: true, sucursal: { select: { name: true } } },
  });
  if (ocupada && ocupada.sucursalId !== user.sucursalId) {
    return {
      error: `Esa empresa ya esta asignada a ${ocupada.sucursal.name}. Una empresa no puede ser dos sucursales.`,
    };
  }

  await prisma.analyticsEmpresa.upsert({
    where: { sucursalId: user.sucursalId },
    create: {
      organizationId: user.organizationId,
      conexionId: conexion.id,
      sucursalId: user.sucursalId,
      idEmpresa,
      nombreAlla,
    },
    update: { conexionId: conexion.id, idEmpresa, nombreAlla },
  });

  revalidatePath("/settings/punto-de-venta");
  return {};
}

/**
 * Baja el dia de hoy, provisional.
 *
 * Esto es lo que hace el boton de Refrescar. Provisional porque el dia no ha cerrado: sirve para
 * mirar como va, no para costear.
 *
 * "Hoy" es hoy en Mexico, no en el servidor. Con `new Date()` esto pedia el dia equivocado a
 * partir de las 6 de la tarde --justo a la hora en que a un restaurante le interesa mirar como
 * va-- y el portal contestaba un dia vacio sin error ninguno.
 */
export async function refrescarHoy(): Promise<EstadoAnalytics> {
  const user = await requireSucursalContext();

  const { resultados, error } = await bajarDias(
    prisma,
    user.organizationId,
    [{ fecha: todayAsUtcDate(), firme: false }],
    user.sucursalId,
  );
  if (error) return { error };

  const mio = resultados[0];
  if (!mio) return { error: "Esta sucursal no tiene asignada su empresa de Analytics." };
  if (mio.error) return { error: mio.error };

  revalidatePath("/settings/punto-de-venta");
  return {
    aviso: `Listo: ${mio.renglones} ${
      mio.renglones === 1 ? "producto" : "productos"
    }, $${mio.total.toLocaleString("es-MX", { minimumFractionDigits: 2 })} en lo que va del dia.`,
  };
}

/**
 * Baja un dia cualquiera, para rellenar lo que falte y para comparar contra lo que ya se
 * cargo a mano.
 *
 * Un dia que ya cerro se guarda FIRME; el de hoy, provisional. La diferencia no es cosmetica:
 * lo firme ya no se deja pisar por un refresco posterior, asi que marcar firme un dia que
 * todavia esta corriendo congelaria un numero a medias.
 */
export async function bajarUnDia(_previo: EstadoAnalytics, formData: FormData) {
  const user = await requireSucursalContext();

  const texto = String(formData.get("fecha") ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(texto)) return { error: "Elige una fecha." };

  const hoy = todayDateInputValue();
  if (texto > hoy) return { error: "Ese dia no ha llegado todavia." };

  const [a, m, d] = texto.split("-").map(Number);
  const fecha = new Date(Date.UTC(a, m - 1, d));
  if (Number.isNaN(fecha.getTime())) return { error: "Esa fecha no se entiende." };

  const { resultados, error } = await bajarDias(
    prisma,
    user.organizationId,
    [{ fecha, firme: texto < hoy }],
    user.sucursalId,
  );
  if (error) return { error };

  const mio = resultados[0];
  if (!mio) return { error: "Esta sucursal no tiene asignada su empresa de Analytics." };
  if (mio.error) return { error: mio.error };

  revalidatePath("/settings/punto-de-venta");
  const dinero = mio.total.toLocaleString("es-MX", { minimumFractionDigits: 2 });
  return {
    aviso:
      texto < hoy
        ? `Listo: ${mio.renglones} productos, $${dinero}. Ese dia ya cerro, asi que quedo firme.`
        : `Listo: ${mio.renglones} productos, $${dinero} en lo que va del dia.`,
  };
}

/**
 * Convierte un dia ya bajado en ventas de Fondo.
 *
 * Es reversible: el dia se puede borrar desde Ventas, igual que uno cargado por archivo.
 */
export async function cargarUnDia(descargaId: string): Promise<EstadoAnalytics> {
  const user = await requireSucursalContext();

  // La descarga se comprueba contra la sucursal activa antes de tocarla: el id viaja desde el
  // navegador y sin esto se podria cargar el dia de otra sucursal cambiandolo a mano.
  const mia = await prisma.analyticsDescarga.findFirst({
    where: { id: descargaId, sucursalId: user.sucursalId },
    select: { id: true },
  });
  if (!mia) return { error: "Ese dia no es de esta sucursal." };

  const r = await cargarDescarga(descargaId, user.id);
  if (r.error) return { error: r.error };

  revalidatePath("/settings/punto-de-venta");
  revalidatePath("/sales");
  revalidatePath("/menu-engineering");

  const dinero = (n: number) => `$${n.toLocaleString("es-MX", { minimumFractionDigits: 2 })}`;
  const partes = [`Cargados ${r.cargados} productos, ${dinero(r.dineroCargado ?? 0)}.`];
  if ((r.pendientes ?? 0) > 0) {
    partes.push(
      `Faltan ${r.pendientes} sin receta (${dinero(r.dineroPendiente ?? 0)}): amarralos en Ventas, ` +
        `en Vinculaciones, y ese dinero entra solo.`,
    );
  }
  if (Math.abs(r.desviacion ?? 0) > 0.01) {
    partes.push(`Ojo: ${dinero(r.desviacion ?? 0)} de diferencia por redondeo del precio.`);
  }
  return { aviso: partes.join(" ") };
}

/**
 * Trae lo que va del dia, pero solo si lo que hay ya esta viejo.
 *
 * La llaman las pantallas donde se miran numeros del dia al abrirlas. Nunca avienta: una falla
 * del portal de otro no debe estorbar una pantalla que ya tiene algo que ensenar.
 */
export async function refrescarSiHaceFalta(): Promise<{ actualizado: boolean }> {
  try {
    const user = await requireSucursalContext();
    const r = await refrescarHoySiHaceFalta(user.organizationId, user.sucursalId);
    if (r.actualizado) {
      revalidatePath("/existencias");
      revalidatePath("/sales");
    }
    return { actualizado: r.actualizado };
  } catch {
    return { actualizado: false };
  }
}

/** Apaga la conexion sin borrar la contrasena ni lo ya bajado. */
export async function cambiarEstadoAnalytics(activa: boolean): Promise<EstadoAnalytics> {
  const user = await requireSucursalContext();
  if (user.role !== "OWNER") return { error: "Solo el dueno de la cuenta puede hacer esto." };

  const conexion = await prisma.analyticsConexion.findUnique({
    where: { organizationId: user.organizationId },
    select: { id: true },
  });
  if (!conexion) return { error: "No hay conexion que apagar." };

  await prisma.analyticsConexion.update({ where: { id: conexion.id }, data: { activa } });
  revalidatePath("/settings/punto-de-venta");
  return {};
}
