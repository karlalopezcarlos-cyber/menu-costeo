"use server";

import { revalidatePath } from "next/cache";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/tenant";
import { PANEL_DEFS } from "@/lib/permissions";
import type { Panel } from "@/generated/prisma/client";

function parseAllowedPanels(formData: FormData): Panel[] {
  const valid = new Set(PANEL_DEFS.map((p) => p.key));
  return formData
    .getAll("allowedPanels")
    .map((v) => String(v))
    .filter((v): v is Panel => valid.has(v as Panel));
}

export async function updateOrgUser(
  organizationId: string,
  userId: string,
  _prevState: { error?: string } | undefined,
  formData: FormData,
): Promise<{ error?: string }> {
  try {
    await requireRole(["SUPERADMIN"]);

    const target = await prisma.user.findFirst({
    // Por membresia y no por el campo organizationId: una persona puede estar en varios
    // negocios, y su campo apunta a uno solo. Scoping igual de apretado, fuente correcta.
    where: { id: userId, organizaciones: { some: { organizationId } } },
  });
    if (!target) throw new Error("Usuario no encontrado.");

    const email = String(formData.get("email") ?? "").trim().toLowerCase();
    const name = String(formData.get("name") ?? "").trim();
    const password = String(formData.get("password") ?? "");
    const allowedPanels = target.role === "OWNER" ? target.allowedPanels : parseAllowedPanels(formData);

    let sucursalIds: string[] = [];
    if (target.role !== "OWNER") {
      sucursalIds = [...new Set(formData.getAll("sucursalIds").map((v) => String(v)))];
      if (sucursalIds.length === 0) throw new Error("Asigna al menos una sucursal al usuario.");
      const count = await prisma.sucursal.count({ where: { id: { in: sucursalIds }, organizationId } });
      if (count !== sucursalIds.length) throw new Error("Una o mas sucursales seleccionadas son invalidas.");
    }

    if (!email) throw new Error("El correo es obligatorio.");
    if (email !== target.email) {
      const existing = await prisma.user.findUnique({ where: { email } });
      if (existing) throw new Error("Ya existe un usuario con ese correo.");
    }
    if (password && password.length < 8) {
      throw new Error("La contrasena debe tener al menos 8 caracteres.");
    }

    await prisma.$transaction([
      prisma.user.update({
        where: { id: target.id },
        data: {
          email,
          name: name || null,
          allowedPanels,
          ...(password ? { hashedPassword: await bcrypt.hash(password, 10) } : {}),
        },
      }),
      ...(target.role !== "OWNER"
        ? [
            prisma.userSucursal.deleteMany({ where: { userId: target.id } }),
            prisma.userSucursal.createMany({
              data: sucursalIds.map((sucursalId) => ({ userId: target.id, sucursalId })),
            }),
          ]
        : []),
    ]);
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo actualizar el usuario." };
  }

  revalidatePath(`/admin/organizations/${organizationId}`);
  revalidatePath("/admin/organizations");
  return {};
}

export async function toggleOrgUserActive(
  organizationId: string,
  userId: string,
  isActive: boolean,
): Promise<void> {
  await requireRole(["SUPERADMIN"]);

  const target = await prisma.user.findFirst({
    // Por membresia y no por el campo organizationId: una persona puede estar en varios
    // negocios, y su campo apunta a uno solo. Scoping igual de apretado, fuente correcta.
    where: { id: userId, organizaciones: { some: { organizationId } } },
  });
  if (!target) throw new Error("Usuario no encontrado.");

  await prisma.user.update({ where: { id: target.id }, data: { isActive } });

  revalidatePath(`/admin/organizations/${organizationId}`);
  revalidatePath("/admin/organizations");
}

/**
 * Conecta a una persona que YA tiene cuenta con este negocio.
 *
 * Esta es la unica puerta para dar acceso cruzado, y esta aqui a proposito: ningun dueno puede
 * meterse a si mismo ni meter a otro en un negocio ajeno. Solo quien administra el sistema.
 *
 * Ojo con lo que implica: el papel es uno solo por persona y vale en todos sus negocios, asi que
 * conectar aqui a alguien que es OWNER lo vuelve dueno TAMBIEN de este negocio. La pantalla lo
 * advierte antes de que se pique el boton.
 */
export async function conectarPersonaANegocio(
  organizationId: string,
  _prevState: { error?: string; ok?: string } | undefined,
  formData: FormData,
): Promise<{ error?: string; ok?: string }> {
  try {
    await requireRole(["SUPERADMIN"]);

    const email = String(formData.get("email") ?? "").trim().toLowerCase();
    if (!email) throw new Error("Escribe el correo de la persona.");

    const persona = await prisma.user.findUnique({
      where: { email },
      select: { id: true, name: true, role: true },
    });
    if (!persona) {
      throw new Error(
        "No hay ninguna cuenta con ese correo. Si es alguien nuevo, dalo de alta desde su propio negocio.",
      );
    }

    const negocio = await prisma.organization.findUnique({
      where: { id: organizationId },
      select: { name: true },
    });
    if (!negocio) throw new Error("Negocio no encontrado.");

    // El unique de la tabla ya impide duplicados; esto solo cambia el reventon por una frase.
    const yaEsta = await prisma.userOrganization.findUnique({
      where: { userId_organizationId: { userId: persona.id, organizationId } },
      select: { id: true },
    });
    if (yaEsta) throw new Error(`${persona.name ?? email} ya entra a ${negocio.name}.`);

    await prisma.userOrganization.create({ data: { userId: persona.id, organizationId } });

    revalidatePath(`/admin/organizations/${organizationId}`);
    return { ok: `${persona.name ?? email} ya puede entrar a ${negocio.name}.` };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo conectar a esa persona." };
  }
}

/**
 * Le quita a una persona el acceso a este negocio.
 *
 * No borra la cuenta ni nada de lo que haya capturado: solo la desconecta. Lo que firmo sigue
 * firmado con su nombre en los demas negocios.
 *
 * Se niega a dejar a alguien sin ningun negocio. Una cuenta asi puede entrar pero no tiene a
 * donde llegar, y eso se ve como una falla en vez de como una decision; para retirar a alguien
 * del todo esta el boton de desactivar, que si deja rastro de que fue a proposito.
 */
export async function desconectarPersonaDeNegocio(
  organizationId: string,
  userId: string,
): Promise<void> {
  await requireRole(["SUPERADMIN"]);

  const cuantos = await prisma.userOrganization.count({ where: { userId } });
  if (cuantos <= 1) {
    throw new Error(
      "Este es el unico negocio de esa persona. Si ya no debe entrar, desactiva su cuenta en vez de desconectarla.",
    );
  }

  await prisma.userOrganization.deleteMany({ where: { userId, organizationId } });

  revalidatePath(`/admin/organizations/${organizationId}`);
  revalidatePath("/admin/organizations");
}
