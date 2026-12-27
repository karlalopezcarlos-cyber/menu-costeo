"use server";

import { revalidatePath } from "next/cache";
import bcrypt from "bcryptjs";
import sharp from "sharp";
import { prisma } from "@/lib/prisma";
import { requireOrgSession } from "@/lib/tenant";
import {
  PANEL_DEFS,
  PERMISSION_DEFS,
  administraUsuarios,
  hasPermission,
  veTodasLasSucursales,
} from "@/lib/permissions";
import { almacenesVisibles, recortarALoSuyo } from "@/lib/almacenes/permiso";
import { normalizarUsuario } from "@/lib/usuario-de-acceso";
import { revisarContrasenaNueva } from "@/lib/contrasena";
import type { Panel, UserPermission } from "@/generated/prisma/client";

const ALLOWED_LOGO_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_LOGO_SIZE = 4 * 1024 * 1024;

/** Para lo que es de la organizacion entera: su nombre y su logo. */
async function requireOwner() {
  const user = await requireOrgSession();
  if (user.role !== "OWNER") throw new Error("Solo el dueno de la cuenta puede hacer eso.");
  return user;
}

/**
 * Quien esta administrando usuarios, junto con las sucursales que puede repartir.
 *
 * La duena reparte todas las de su organizacion; el encargado solo las suyas. Esa es la pieza
 * que impide que un encargado se amplie el alcance: no puede dar acceso a una sucursal a la que
 * el mismo no entra, asi que tampoco puede darse de alta un comodin y entrar con el.
 *
 * Las sucursales del encargado se leen de la BASE, no de su sesion. El token se firmo cuando
 * entro y puede traer sucursales que ya le quitaron; para operar su dia eso da igual, pero para
 * REPARTIR accesos no: ahi la lista tiene que ser la vigente.
 */
async function requireAdminDeUsuarios() {
  const user = await requireOrgSession();
  if (!administraUsuarios(user.role)) {
    throw new Error("Tu usuario no puede administrar usuarios.");
  }

  const puedeRepartir = veTodasLasSucursales(user.role)
    ? (
        await prisma.sucursal.findMany({
          where: { organizationId: user.organizationId },
          select: { id: true },
        })
      ).map((s) => s.id)
    : (
        await prisma.userSucursal.findMany({
          where: { userId: user.id },
          select: { sucursalId: true },
        })
      ).map((s) => s.sucursalId);

  return {
    ...user,
    puedeRepartir: new Set(puedeRepartir),
    ...(await almacenesQuePuedeRepartir(user)),
  };
}

/**
 * Los almacenes que quien administra puede repartir, y si el mismo esta restringido.
 *
 * Lo segundo es lo importante y no es simetrico con las sucursales. Como una lista de almacenes
 * vacia quiere decir TODOS, dejar las casillas en blanco no es "no le doy ninguno" sino "se los
 * doy todos". Un encargado que solo ve la barra podria entonces dar de alta a alguien sin marcar
 * nada y ese alguien veria la panaderia: su propio limite se brincaria por interposita persona.
 * Por eso, cuando quien administra esta restringida, marcar al menos uno es obligatorio (ver
 * resolveWarehouseIds).
 *
 * Se leen de la BASE y no de la sesion, por la misma razon que las sucursales: el token se
 * firmo cuando entro y puede traer marcas que ya le cambiaron. Para operar su dia da igual;
 * para repartir accesos, no.
 */
async function almacenesQuePuedeRepartir(user: { id: string; role: string; organizationId: string }) {
  const delNegocio = await prisma.warehouse.findMany({
    where: { organizationId: user.organizationId, archivedAt: null },
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  });

  const mios = await prisma.userWarehouse.findMany({
    where: { userId: user.id },
    select: { warehouseId: true },
  });
  const suyos = recortarALoSuyo(
    delNegocio,
    almacenesVisibles({ role: user.role, warehouseIds: mios.map((m) => m.warehouseId) }),
  );

  return {
    almacenesRepartibles: new Set(suyos.map((a) => a.id)),
    yoEstoyRestringida: suyos.length !== delNegocio.length,
  };
}

/**
 * Los almacenes que se le marcan, validados contra los que quien administra puede repartir.
 *
 * Dejarlo vacio es legitimo y es lo normal: quiere decir que ve todos los de su sucursal, que
 * es como funcionaban las 15 sucursales antes de que esto existiera. Lo unico que no se vale es
 * dejarlo vacio cuando quien administra esta restringida; ver almacenesQuePuedeRepartir.
 */
function resolveWarehouseIds(
  repartibles: Set<string>,
  yoEstoyRestringida: boolean,
  formData: FormData,
): string[] {
  const ids = [...new Set(formData.getAll("warehouseIds").map((v) => String(v)))];
  if (ids.some((id) => !repartibles.has(id))) {
    throw new Error("Solo puedes asignar almacenes que tu mismo puedes ver.");
  }
  if (ids.length === 0 && yoEstoyRestringida) {
    throw new Error(
      "Marcale al menos un almacen. Sin marcar ninguno veria todos, y tu no los ves todos.",
    );
  }
  return ids;
}

type AdminDeUsuarios = Awaited<ReturnType<typeof requireAdminDeUsuarios>>;

/**
 * El rol que se le va a poner a esta persona.
 *
 * Solo la duena nombra encargados. Si un encargado pudiera nombrar a otro, podria clonar su
 * propio poder y el alcance dejaria de depender de ella.
 */
function resolverRol(admin: AdminDeUsuarios, formData: FormData): "STAFF" | "MANAGER" {
  const pedido = String(formData.get("role") ?? "STAFF");
  if (pedido !== "STAFF" && pedido !== "MANAGER") throw new Error("Rol invalido.");
  if (pedido === "MANAGER" && !veTodasLasSucursales(admin.role)) {
    throw new Error("Solo el dueno de la cuenta puede nombrar encargados de sucursal.");
  }
  return pedido;
}

/**
 * El usuario sobre el que se va a actuar, con los candados ya aplicados.
 *
 * Al dueno no lo toca nadie desde aqui (su cuenta se edita en "Tu cuenta"). Un encargado ademas:
 * no se toca a si mismo —seria ampliarse el alcance—, no toca a otro encargado, y solo alcanza a
 * quien trabaja UNICAMENTE en sucursales suyas: si esa persona tambien esta en otra sucursal, no
 * es suya y editarla seria tocar una sucursal ajena.
 */
async function cargarObjetivo(admin: AdminDeUsuarios, userId: string) {
  const target = await prisma.user.findFirst({
    where: { id: userId, organizationId: admin.organizationId },
    include: { sucursales: { select: { sucursalId: true } } },
  });
  if (!target) throw new Error("Usuario no encontrado.");
  if (target.role === "OWNER") {
    throw new Error("No se puede editar al dueno de la cuenta desde aqui.");
  }

  if (!veTodasLasSucursales(admin.role)) {
    if (target.id === admin.id) {
      throw new Error("Tu propia cuenta se edita arriba, en “Tu cuenta”.");
    }
    if (target.role !== "STAFF") {
      throw new Error("Un encargado solo administra al personal de su sucursal.");
    }
    const ajena =
      target.sucursales.length === 0 ||
      target.sucursales.some((s) => !admin.puedeRepartir.has(s.sucursalId));
    if (ajena) {
      throw new Error("Esa persona tambien trabaja en otra sucursal: solo el dueno la puede editar.");
    }
  }

  return target;
}

function parsePermissions(formData: FormData): UserPermission[] {
  const valid = new Set(PERMISSION_DEFS.map((p) => p.key));
  return formData
    .getAll("permissions")
    .map((v) => String(v))
    .filter((v): v is UserPermission => valid.has(v as UserPermission));
}

/**
 * Nadie reparte un permiso que el mismo no tiene.
 *
 * Sin esto, un encargado --que administra a su gente pero NO hereda los permisos marcados
 * `soloExplicito`-- podria darle "cerrar periodos" a un STAFF suyo y cerrar por interposita
 * persona. El encargado puede seguir administrando usuarios; lo que no puede es repartir
 * una llave que a el no le dieron.
 */
function exigirQuePuedaOtorgar(
  quienAdministra: { role: string; permissions: UserPermission[] },
  pedidos: UserPermission[],
): void {
  for (const permiso of pedidos) {
    if (hasPermission(quienAdministra.role, quienAdministra.permissions, permiso)) continue;
    const def = PERMISSION_DEFS.find((p) => p.key === permiso);
    throw new Error(
      `No puedes otorgar "${def?.label ?? permiso}" porque tu no lo tienes. Pideselo al dueno.`,
    );
  }
}

function parseAllowedPanels(formData: FormData): Panel[] {
  const valid = new Set(PANEL_DEFS.map((p) => p.key));
  return formData
    .getAll("allowedPanels")
    .map((v) => String(v))
    .filter((v): v is Panel => valid.has(v as Panel));
}

export async function updateOrganizationName(
  _prevState: { error?: string } | undefined,
  formData: FormData,
): Promise<{ error?: string }> {
  try {
    const user = await requireOwner();
    const name = String(formData.get("name") ?? "").trim();
    if (!name) throw new Error("El nombre no puede quedar vacio.");

    await prisma.organization.update({
      where: { id: user.organizationId },
      data: { name },
    });
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo actualizar el nombre." };
  }

  revalidatePath("/settings/users");
  return {};
}

export async function updateOrgLogo(
  _prevState: { error?: string } | undefined,
  formData: FormData,
): Promise<{ error?: string }> {
  try {
    const user = await requireOwner();

    const file = formData.get("logo");
    if (!(file instanceof File) || file.size === 0) throw new Error("Selecciona una imagen.");
    if (!ALLOWED_LOGO_TYPES.includes(file.type)) {
      throw new Error("La imagen debe ser JPG, PNG o WEBP.");
    }
    if (file.size > MAX_LOGO_SIZE) {
      throw new Error("La imagen no debe pesar mas de 4MB.");
    }

    const original = Buffer.from(await file.arrayBuffer());
    // A diferencia de las fotos de receta (normalizadas a JPEG), el logo se normaliza a PNG para
    // conservar transparencia: se usa como marca de agua de fondo en los PDFs, y un fondo solido
    // detras del logo se veria como un rectangulo encima del contenido.
    const buffer = await sharp(original).rotate().png().toBuffer();

    await prisma.organization.update({
      where: { id: user.organizationId },
      data: { logo: buffer, logoMimeType: "image/png" },
    });
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo actualizar el logo." };
  }

  revalidatePath("/settings/users");
  return {};
}

export async function removeOrgLogo(): Promise<void> {
  const user = await requireOwner();

  await prisma.organization.update({
    where: { id: user.organizationId },
    data: { logo: null, logoMimeType: null },
  });

  revalidatePath("/settings/users");
}

/**
 * Las sucursales que se le asignan, validadas contra lo que quien administra puede repartir.
 *
 * Ese conjunto ya trae el limite de cada quien (todas las de la organizacion para la duena, solo
 * las suyas para el encargado), asi que una sucursal de otra organizacion tampoco pasa: no esta
 * en la lista de nadie.
 */
function resolveSucursalIds(puedeRepartir: Set<string>, formData: FormData): string[] {
  const ids = [...new Set(formData.getAll("sucursalIds").map((v) => String(v)))];
  if (ids.length === 0) throw new Error("Asigna al menos una sucursal al usuario.");
  if (ids.some((id) => !puedeRepartir.has(id))) {
    throw new Error("Solo puedes asignar sucursales a las que tu mismo tienes acceso.");
  }
  return ids;
}

/**
 * Nombre y apellidos de la persona, obligatorios al dar de alta.
 *
 * Antes era un solo campo libre y opcional, y lo que terminaba ahi eran apodos o claves de
 * acceso. Como ese texto es el que firma las bitacoras —quien capturo una venta, quien corrigio
 * un conteo—, tiene que ser el nombre de una persona para que sirva de algo.
 */
function parseNombrePersona(formData: FormData): {
  firstName: string;
  lastName: string;
  name: string;
} {
  const firstName = String(formData.get("firstName") ?? "").trim();
  const lastName = String(formData.get("lastName") ?? "").trim();

  if (!firstName) throw new Error("Captura el nombre de la persona.");
  if (!lastName) throw new Error("Captura los apellidos de la persona.");

  return { firstName, lastName, name: `${firstName} ${lastName}` };
}

/**
 * El usuario para entrar, ya validado y libre.
 *
 * La revision de "ya existe" es una comodidad para dar un mensaje claro: quien de verdad lo
 * impide es el indice unico de la base, que no se puede ganar por carrera.
 */
async function resolverUsuario(formData: FormData, propioId?: string): Promise<string | null> {
  const revisado = normalizarUsuario(formData.get("username"));
  if (!revisado.ok) throw new Error(revisado.error);
  if (!revisado.username) return null;

  const ocupado = await prisma.user.findUnique({
    where: { username: revisado.username },
    select: { id: true },
  });
  if (ocupado && ocupado.id !== propioId) {
    throw new Error(`El usuario "${revisado.username}" ya lo tiene alguien mas.`);
  }
  return revisado.username;
}

/**
 * La contrasena nueva del formulario, ya hasheada y lista para guardar.
 *
 * Las reglas estan en lib/contrasena para que sean las mismas en los cuatro caminos por los que
 * se puede cambiar una. Aqui solo se traduce el resultado a la excepcion que atrapan las
 * acciones, y se hashea.
 */
async function hashDeContrasenaNueva(
  formData: FormData,
  prohibidas: (string | null | undefined)[],
): Promise<string> {
  const revisada = revisarContrasenaNueva(
    formData.get("password"),
    formData.get("passwordConfirm"),
    prohibidas,
  );
  if (!revisada.ok) throw new Error(revisada.error);
  return bcrypt.hash(revisada.contrasena, 10);
}

export async function createUser(
  _prevState: { error?: string } | undefined,
  formData: FormData,
): Promise<{ error?: string }> {
  try {
    const user = await requireAdminDeUsuarios();

    const email = String(formData.get("email") ?? "").trim().toLowerCase();
    const persona = parseNombrePersona(formData);
    const role = resolverRol(user, formData);
    const allowedPanels = parseAllowedPanels(formData);
    const permissions = parsePermissions(formData);
    exigirQuePuedaOtorgar(user, permissions);
    const sucursalIds = resolveSucursalIds(user.puedeRepartir, formData);
    const warehouseIds = resolveWarehouseIds(
      user.almacenesRepartibles,
      user.yoEstoyRestringida,
      formData,
    );

    if (!email) throw new Error("El correo es obligatorio.");

    // Que el correo ya exista dejo de significar "escogiste mal". Desde que una persona puede
    // entrar a varios negocios, casi siempre significa que esa persona YA tiene cuenta --en otro
    // negocio de los mismos socios-- y lo que hace falta no es crearla de nuevo sino conectarla.
    // Eso solo lo hace el superadmin, asi que el mensaje manda ahi en vez de dejar a quien lo lee
    // inventando otro correo con un numero pegado, que es como nacieron davidmtz1 y gerardo2.
    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) {
      throw new Error(
        "Esa persona ya tiene una cuenta. Para darle acceso tambien a este negocio, pideselo a quien administra el sistema: no hace falta crearle otra.",
      );
    }

    const username = await resolverUsuario(formData);
    const hashedPassword = await hashDeContrasenaNueva(formData, [
      persona.name,
      persona.firstName,
      persona.lastName,
      email,
      username,
    ]);

    await prisma.user.create({
      data: {
        email,
        username,
        name: persona.name,
        firstName: persona.firstName,
        lastName: persona.lastName,
        hashedPassword,
        role,
        organizationId: user.organizationId,
        allowedPanels,
        permissions,
        sucursales: { create: sucursalIds.map((sucursalId) => ({ sucursalId })) },
        // Vacio es el caso normal y quiere decir TODOS los almacenes de sus sucursales. Ver
        // lib/almacenes/permiso.ts: la lista solo existe para restringir.
        almacenes: { create: warehouseIds.map((warehouseId) => ({ warehouseId })) },
        // La membresia es lo que de verdad da el acceso; organizationId de arriba ya no se lee.
        // Se da de alta en el negocio de quien lo esta creando y en ninguno mas.
        organizaciones: { create: { organizationId: user.organizationId } },
      },
    });
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo crear el usuario." };
  }

  revalidatePath("/settings/users");
  return {};
}

export async function updateUser(
  userId: string,
  _prevState: { error?: string } | undefined,
  formData: FormData,
): Promise<{ error?: string }> {
  try {
    const user = await requireAdminDeUsuarios();
    const target = await cargarObjetivo(user, userId);

    const email = String(formData.get("email") ?? "").trim().toLowerCase();
    const persona = parseNombrePersona(formData);
    const role = resolverRol(user, formData);
    const allowedPanels = parseAllowedPanels(formData);
    const permissions = parsePermissions(formData);
    exigirQuePuedaOtorgar(user, permissions);
    const sucursalIds = resolveSucursalIds(user.puedeRepartir, formData);
    const warehouseIds = resolveWarehouseIds(
      user.almacenesRepartibles,
      user.yoEstoyRestringida,
      formData,
    );

    if (!email) throw new Error("El correo es obligatorio.");

    if (email !== target.email) {
      const existing = await prisma.user.findUnique({ where: { email } });
      if (existing) throw new Error("Ya existe un usuario con ese correo.");
    }

    const username = await resolverUsuario(formData, target.id);

    await prisma.$transaction([
      prisma.user.update({
        where: { id: target.id },
        data: {
          email,
          username,
          name: persona.name,
          firstName: persona.firstName,
          lastName: persona.lastName,
          role,
          // Un encargado tiene todos los paneles, asi que su formulario no los muestra y aqui
          // llegan vacios. Si despues se le baja a staff, se queda sin ninguno hasta que se le
          // marquen: quedarse corto de accesos se nota y se arregla; quedarse largo, no.
          allowedPanels,
          permissions,
        },
      }),
      prisma.userSucursal.deleteMany({ where: { userId: target.id } }),
      prisma.userSucursal.createMany({
        data: sucursalIds.map((sucursalId) => ({ userId: target.id, sucursalId })),
      }),
      // Se borra y se vuelve a escribir, igual que las sucursales. Quien administra solo pudo
      // marcar lo que el mismo ve, asi que guardar lo que mando nunca le da a esa persona mas
      // de lo que quien la edito tiene.
      prisma.userWarehouse.deleteMany({ where: { userId: target.id } }),
      prisma.userWarehouse.createMany({
        data: warehouseIds.map((warehouseId) => ({ userId: target.id, warehouseId })),
      }),
    ]);
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo actualizar el usuario." };
  }

  revalidatePath("/settings/users");
  return {};
}

export async function toggleUserActive(userId: string, isActive: boolean): Promise<void> {
  const user = await requireAdminDeUsuarios();
  const target = await cargarObjetivo(user, userId);

  await prisma.user.update({ where: { id: target.id }, data: { isActive } });

  revalidatePath("/settings/users");
}

/**
 * Le pone una contrasena nueva a alguien del equipo.
 *
 * No pide la contrasena anterior, y es a proposito: el caso real es "a Gera se le olvido y no
 * puede entrar", y nadie —ni la duena ni la base— puede leer la que tenia. Quien resetea ya es
 * la duena de la cuenta, que de todos modos puede desactivar a esa persona de un clic.
 *
 * Se niega sobre el OWNER por la misma razon que updateUser: el dueno cambia su propia
 * contrasena en su seccion, tecleando la actual.
 */
export async function cambiarContrasenaDeUsuario(
  userId: string,
  _prevState: { error?: string; ok?: boolean } | undefined,
  formData: FormData,
): Promise<{ error?: string; ok?: boolean }> {
  try {
    const user = await requireAdminDeUsuarios();
    const target = await cargarObjetivo(user, userId);

    const hashedPassword = await hashDeContrasenaNueva(formData, [
      target.name,
      target.email,
      target.username,
    ]);

    await prisma.user.update({ where: { id: target.id }, data: { hashedPassword } });
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : "No se pudo cambiar la contrasena.",
    };
  }

  revalidatePath("/settings/users");
  return { ok: true };
}

/**
 * Los datos de quien esta firmado: su nombre, su correo y su usuario.
 *
 * Va aparte porque la tabla se niega a tocar al dueno a proposito —ahi se reparten paneles y
 * permisos, y el dueno los tiene todos—, pero sigue siendo una persona que se cambia el apellido
 * o el correo. Lo mismo vale para un encargado, que tampoco se administra a si mismo desde la
 * tabla.
 *
 * No pide rol de nada: solo toca el renglon de quien esta firmado, y cualquiera tiene derecho a
 * corregir su propio nombre. Lo que no puede es cambiarse el rol ni las sucursales, que no estan
 * en este formulario.
 */
export async function actualizarMiCuenta(
  _prevState: { error?: string; ok?: boolean } | undefined,
  formData: FormData,
): Promise<{ error?: string; ok?: boolean }> {
  try {
    const user = await requireOrgSession();

    const persona = parseNombrePersona(formData);
    const email = String(formData.get("email") ?? "").trim().toLowerCase();
    if (!email) throw new Error("El correo es obligatorio.");

    const ocupado = await prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (ocupado && ocupado.id !== user.id) {
      throw new Error("Ya existe un usuario con ese correo.");
    }

    const username = await resolverUsuario(formData, user.id);

    await prisma.user.update({
      where: { id: user.id },
      data: {
        email,
        username,
        name: persona.name,
        firstName: persona.firstName,
        lastName: persona.lastName,
      },
    });
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudieron guardar tus datos." };
  }

  revalidatePath("/settings/users");
  return { ok: true };
}

/**
 * Quien esta firmado cambia su propia contrasena.
 *
 * Aqui si se pide la actual, al contrario que al resetearle la contrasena a alguien del equipo.
 * Son dos situaciones distintas: resetear es un acto de administracion sobre otra cuenta, y esto
 * es la llave de la cuenta entera. Una sesion olvidada abierta en una tablet no deberia alcanzar
 * para quedarse con el negocio.
 */
export async function cambiarMiContrasena(
  _prevState: { error?: string; ok?: boolean } | undefined,
  formData: FormData,
): Promise<{ error?: string; ok?: boolean }> {
  try {
    const user = await requireOrgSession();

    const yo = await prisma.user.findUnique({
      where: { id: user.id },
      select: { id: true, name: true, email: true, username: true, hashedPassword: true },
    });
    if (!yo) throw new Error("No se encontro tu usuario.");

    const actual = String(formData.get("currentPassword") ?? "");
    if (!actual) throw new Error("Captura tu contrasena actual.");
    if (!(await bcrypt.compare(actual, yo.hashedPassword))) {
      throw new Error("Tu contrasena actual no es correcta.");
    }

    const hashedPassword = await hashDeContrasenaNueva(formData, [
      yo.name,
      yo.email,
      yo.username,
    ]);

    await prisma.user.update({ where: { id: yo.id }, data: { hashedPassword } });
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : "No se pudo cambiar tu contrasena.",
    };
  }

  revalidatePath("/settings/users");
  return { ok: true };
}
