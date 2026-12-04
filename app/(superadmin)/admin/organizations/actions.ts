"use server";

import { revalidatePath } from "next/cache";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";
import { requireRole } from "@/lib/tenant";
import { HIJAS_SIN_NEGOCIO, TABLAS_DEL_NEGOCIO } from "./listas-de-borrado";

export type CreateOrganizationState = {
  error?: string;
  success?: { orgName: string; email: string; password: string };
};

export async function createOrganization(
  _prevState: CreateOrganizationState,
  formData: FormData,
): Promise<CreateOrganizationState> {
  try {
    await requireRole(["SUPERADMIN"]);

    const orgName = String(formData.get("orgName") ?? "").trim();
    const ownerName = String(formData.get("ownerName") ?? "").trim();
    const ownerEmail = String(formData.get("ownerEmail") ?? "").trim().toLowerCase();
    const ownerPassword = String(formData.get("ownerPassword") ?? "");

    if (!orgName) throw new Error("El nombre del restaurante es obligatorio.");
    if (!ownerEmail || !ownerPassword) throw new Error("Correo y contrasena del dueno son obligatorios.");
    if (ownerPassword.length < 8) throw new Error("La contrasena debe tener al menos 8 caracteres.");

    const hashedPassword = await bcrypt.hash(ownerPassword, 10);

    await prisma.$transaction(async (tx) => {
      const org = await tx.organization.create({ data: { name: orgName } });
      await tx.sucursal.create({
        data: { organizationId: org.id, name: "Sucursal Principal", isCentral: true },
      });
      await tx.user.create({
        data: {
          email: ownerEmail,
          hashedPassword,
          name: ownerName || null,
          role: "OWNER",
          organizationId: org.id,
          // Sin esta fila la cuenta se crea pero no entra a ningun lado: el acceso vive aqui.
          organizaciones: { create: { organizationId: org.id } },
        },
      });
    });

    revalidatePath("/admin/organizations");
    // No redirigimos: regresamos las credenciales en claro (solo existen en este request, nunca
    // se guardan sin hashear) para que la pantalla pueda mostrarlas y copiarlas.
    return { success: { orgName, email: ownerEmail, password: ownerPassword } };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo crear el cliente." };
  }
}

export async function toggleOrganizationActive(organizationId: string, isActive: boolean) {
  await requireRole(["SUPERADMIN"]);

  await prisma.organization.update({
    where: { id: organizationId },
    data: { isActive },
  });

  revalidatePath("/admin/organizations");
}

/**
 * Cambia el nombre con el que se ve un cliente. Solo el nombre: no mueve datos ni accesos.
 *
 * Se rechaza un nombre que ya tenga otro cliente, y no por pulcritud: el boton de Eliminar pide
 * escribir el nombre exacto para confirmar. Con dos clientes llamados igual, esa confirmacion
 * deja de distinguir cual de los dos se esta borrando.
 */
export async function renameOrganization(
  organizationId: string,
  nombre: string,
): Promise<{ error?: string }> {
  try {
    await requireRole(["SUPERADMIN"]);

    const limpio = nombre.trim();
    if (!limpio) return { error: "El nombre no puede quedar vacio." };
    if (limpio.length > 120) return { error: "El nombre es demasiado largo." };

    const repetido = await prisma.organization.findFirst({
      where: { id: { not: organizationId }, name: { equals: limpio, mode: "insensitive" } },
      select: { id: true },
    });
    if (repetido) return { error: "Ya hay otro cliente con ese nombre." };

    await prisma.organization.update({ where: { id: organizationId }, data: { name: limpio } });

    revalidatePath("/admin/organizations");
    revalidatePath(`/admin/organizations/${organizationId}`);
    return {};
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo cambiar el nombre." };
  }
}

/**
 * El candado: que la lista de arriba siga completa.
 *
 * Esta lista ya se quedo corta una vez. Se escribio con 18 tablas, al sistema le crecieron 20
 * encima, y el boton de Eliminar dejo de funcionar con CUALQUIER cliente sin que nadie se
 * enterara, porque el error que salia era el de Postgres: ilegible y sobre una tabla al azar.
 *
 * Asi que antes de borrar nada se le pregunta a la base cuales tablas cuelgan del negocio y se
 * compara. Si falta alguna, se truena ANTES de empezar y diciendo su nombre, que es justo lo que
 * la proxima persona necesita leer para arreglarlo en un minuto.
 */
async function revisarQueNoFalteNinguna(tx: Prisma.TransactionClient) {
  const [delNegocio, hijas] = await Promise.all([
    // Tablas con llave propia al negocio.
    tx.$queryRawUnsafe<Array<{ tabla: string }>>(`
      SELECT DISTINCT c.conrelid::regclass::text AS tabla
      FROM pg_constraint c
      WHERE c.contype = 'f'
        AND c.confrelid = 'organizations'::regclass
        AND c.confdeltype <> 'c'
    `),
    // Tablas que cuelgan de una de esas y no tienen llave al negocio: las hijas.
    tx.$queryRawUnsafe<Array<{ tabla: string }>>(
      `
      SELECT DISTINCT c.conrelid::regclass::text AS tabla
      FROM pg_constraint c
      WHERE c.contype = 'f'
        AND c.confdeltype <> 'c'
        AND c.conrelid <> c.confrelid
        AND c.confrelid::regclass::text = ANY($1::text[])
        AND c.conrelid::regclass::text <> ALL($1::text[])
    `,
      TABLAS_DEL_NEGOCIO,
    ),
  ]);

  const enLaLista = new Set(TABLAS_DEL_NEGOCIO);
  const hijasEnLaLista = new Set(HIJAS_SIN_NEGOCIO.map((h) => h.tabla));

  const faltan = [
    ...delNegocio.map((f) => f.tabla).filter((t) => t !== "organizations" && !enLaLista.has(t)),
    ...hijas.map((f) => f.tabla).filter((t) => !hijasEnLaLista.has(t)),
  ].sort();

  if (faltan.length > 0) {
    throw new Error(
      `No se puede borrar: al sistema le crecieron tablas que este borrado no conoce (${faltan.join(", ")}). ` +
        "Hay que agregarlas a listas-de-borrado.ts, en el orden que les toque, antes de poder borrar clientes.",
    );
  }
}

/**
 * Borra permanentemente un cliente (organizacion) y absolutamente todos sus datos: usuarios,
 * sucursales, catalogo, y todo lo capturado. A diferencia de desactivar, esto no se puede
 * deshacer.
 *
 * Se vacian las tablas una por una en lugar de dejar que la base lo haga en cascada, porque las
 * llaves son RESTRICT a proposito: fuera de aqui, borrar un producto NO debe llevarse callado los
 * renglones de un pedido. El precio de esa decision es esta lista, y el candado de arriba es lo
 * que impide que vuelva a quedarse corta.
 */
/**
 * Devuelve el error en texto en vez de tronar, a proposito: en produccion Next esconde el mensaje
 * de un server action que lanza una excepcion y en pantalla solo queda un error generico. El
 * candado de arriba vive justamente en su mensaje -el nombre de la tabla que falta-, asi que
 * tenia que llegar hasta el boton para servir de algo.
 */
export async function deleteOrganization(organizationId: string): Promise<{ error?: string }> {
  try {
    await requireRole(["SUPERADMIN"]);

    await prisma.$transaction(
      async (tx) => {
        await revisarQueNoFalteNinguna(tx);

        for (const h of HIJAS_SIN_NEGOCIO) {
          await tx.$executeRawUnsafe(
            `DELETE FROM "${h.tabla}" WHERE "${h.columna}" IN (SELECT "id" FROM "${h.padre}" WHERE "organizationId" = $1)`,
            organizationId,
          );
        }

        for (const tabla of TABLAS_DEL_NEGOCIO) {
          await tx.$executeRawUnsafe(`DELETE FROM "${tabla}" WHERE "organizationId" = $1`, organizationId);
        }

        await tx.$executeRawUnsafe(`DELETE FROM "organizations" WHERE "id" = $1`, organizationId);
      },
      // Un cliente con un ano de operacion son decenas de miles de renglones repartidos en 49
      // consultas. Con 30 segundos, el borrado de un cliente grande se quedaba a medias.
      { timeout: 120000 },
    );

    revalidatePath("/admin/organizations");
    return {};
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo borrar el cliente." };
  }
}
