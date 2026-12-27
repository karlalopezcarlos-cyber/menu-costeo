"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireOrgSession } from "@/lib/tenant";
import { administraAlmacenes } from "@/lib/permissions";
import { Prisma } from "@/generated/prisma/client";
import {
  puedeCambiarElPorOmision,
  puedeVaciarseElAlmacen,
} from "@/lib/almacenes/candados";

/**
 * Crear y quitar almacenes mueve donde vive TODA la existencia del negocio, no la de una
 * sucursal, asi que hasta hoy era cosa del dueno y nada mas.
 *
 * Ahora tambien lo puede quien traiga el permiso MANAGE_WAREHOUSES, que se otorga uno por uno
 * desde Configuracion > Usuarios: quien lleva el inventario sabe que la barra y la cocina son
 * dos cosas, y no tiene por que recibir ademas los datos fiscales y la tienda en linea para
 * poder darlas de alta. El permiso esta marcado `soloExplicito`, asi que un encargado tampoco
 * lo hereda por ser encargado.
 */
async function requirePermisoDeAlmacenes() {
  const user = await requireOrgSession();
  if (!administraAlmacenes(user.role, user.permissions)) {
    throw new Error("No tienes el permiso para administrar almacenes.");
  }
  return user;
}

function leerNombre(formData: FormData): string {
  const name = String(formData.get("name") ?? "").trim();
  if (!name) throw new Error("El nombre del almacen es obligatorio.");
  if (name.length > 60) throw new Error("El nombre del almacen es demasiado largo.");
  return name;
}

/**
 * Toda escritura filtra por `organizationId` dentro del `where`, no solo al leer. Un id
 * manipulado en el formulario no puede alcanzar el almacen de otro negocio.
 */
async function exigirPropio(organizationId: string, warehouseId: string) {
  const almacen = await prisma.warehouse.findFirst({
    where: { id: warehouseId, organizationId },
    select: { id: true, name: true },
  });
  if (!almacen) throw new Error("Ese almacen no existe en este negocio.");
  return almacen;
}

export async function crearAlmacen(
  _prevState: { error?: string } | undefined,
  formData: FormData,
): Promise<{ error?: string }> {
  try {
    const user = await requirePermisoDeAlmacenes();
    await prisma.warehouse.create({
      data: { organizationId: user.organizationId, name: leerNombre(formData) },
    });
    revalidatePath("/settings/almacenes");
    return {};
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return { error: "Ya existe un almacen con ese nombre." };
    }
    return { error: error instanceof Error ? error.message : "No se pudo crear el almacen." };
  }
}

export async function renombrarAlmacen(
  warehouseId: string,
  nombre: string,
): Promise<{ error?: string }> {
  try {
    const user = await requirePermisoDeAlmacenes();
    const name = nombre.trim();
    if (!name) throw new Error("El nombre del almacen es obligatorio.");
    const hechas = await prisma.warehouse.updateMany({
      where: { id: warehouseId, organizationId: user.organizationId },
      data: { name },
    });
    if (hechas.count === 0) throw new Error("Ese almacen no existe en este negocio.");
    revalidatePath("/settings/almacenes");
    return {};
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return { error: "Ya existe un almacen con ese nombre." };
    }
    return { error: error instanceof Error ? error.message : "No se pudo renombrar." };
  }
}

/** Marca o desmarca que una sucursal tiene este almacen. */
export async function cambiarSucursal(
  warehouseId: string,
  sucursalId: string,
  tenerlo: boolean,
): Promise<{ error?: string }> {
  try {
    const user = await requirePermisoDeAlmacenes();
    await exigirPropio(user.organizationId, warehouseId);

    const sucursal = await prisma.sucursal.findFirst({
      where: { id: sucursalId, organizationId: user.organizationId },
      select: { id: true, name: true, defaultWarehouseId: true },
    });
    if (!sucursal) throw new Error("Esa sucursal no existe en este negocio.");

    if (tenerlo) {
      await prisma.warehouseSucursal.upsert({
        where: { warehouseId_sucursalId: { warehouseId, sucursalId } },
        create: { warehouseId, sucursalId },
        update: {},
      });
    } else {
      // Quitarselo a una sucursal saca su existencia del "Todos" de esa sucursal, igual que
      // apagarlo. Se pregunta solo por ESTA sucursal: lo que tenga en las demas no estorba.
      const vaciar = await puedeVaciarseElAlmacen(user.organizationId, warehouseId, [sucursalId]);
      if (vaciar.error) throw new Error(`No se le puede quitar a ${sucursal.name}. ${vaciar.error}`);

      // Quitarle a una sucursal el almacen que tiene puesto por omision la dejaria apuntando
      // a un almacen que ya no es suyo. Se quita el apuntador en la misma transaccion.
      await prisma.$transaction(async (tx) => {
        await tx.warehouseSucursal.deleteMany({ where: { warehouseId, sucursalId } });
        if (sucursal.defaultWarehouseId === warehouseId) {
          await tx.sucursal.update({ where: { id: sucursalId }, data: { defaultWarehouseId: null } });
        }
      });
    }

    revalidatePath("/settings/almacenes");
    return {};
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo guardar." };
  }
}

/** El almacen al que van las salidas que no dicen de cual. Pasar null lo deja sin respaldo. */
export async function ponerAlmacenPorOmision(
  sucursalId: string,
  warehouseId: string | null,
): Promise<{ error?: string }> {
  try {
    const user = await requirePermisoDeAlmacenes();

    if (warehouseId) {
      await exigirPropio(user.organizationId, warehouseId);
      const lo_tiene = await prisma.warehouseSucursal.count({ where: { warehouseId, sucursalId } });
      if (lo_tiene === 0) {
        throw new Error("Esa sucursal no tiene ese almacen. Marcaselo primero.");
      }
    }

    // Moverlo de un almacen a otro se lleva en silencio toda la historia que no dice de que
    // almacen es. Ver lib/almacenes/candados.ts: ponerlo por primera vez y quitarlo si se
    // permiten; lo que se niega es cambiarlo de lugar.
    const actual = await prisma.sucursal.findFirst({
      where: { id: sucursalId, organizationId: user.organizationId },
      select: { defaultWarehouseId: true },
    });
    if (!actual) throw new Error("Esa sucursal no existe en este negocio.");
    const mover = await puedeCambiarElPorOmision(
      user.organizationId,
      sucursalId,
      actual.defaultWarehouseId,
      warehouseId,
    );
    if (mover.error) throw new Error(mover.error);

    const hechas = await prisma.sucursal.updateMany({
      where: { id: sucursalId, organizationId: user.organizationId },
      data: { defaultWarehouseId: warehouseId },
    });
    if (hechas.count === 0) throw new Error("Esa sucursal no existe en este negocio.");

    revalidatePath("/settings/almacenes");
    return {};
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo guardar." };
  }
}

/**
 * Desactivar deja de ofrecerlo al capturar y no borra nada: los movimientos viejos siguen
 * diciendo de donde salio cada cosa.
 *
 * Lo que si hace es sacarlo de `almacenesDeLaSucursal`, y con el se va su existencia del
 * "Todos" de cada sucursal que lo tenga. Por eso no se puede apagar con mercancia adentro: el
 * saldo de la sucursal bajaria y en ningun lado diria por que. Vaciarlo primero --con un
 * traspaso, una merma o un conteo en cero-- es la unica forma de que los numeros cuadren antes
 * y despues.
 *
 * Volver a prenderlo no pregunta nada: devolver existencia a la vista nunca es el problema.
 */
export async function archivarAlmacen(
  warehouseId: string,
  archivar: boolean,
): Promise<{ error?: string }> {
  try {
    const user = await requirePermisoDeAlmacenes();
    const almacen = await exigirPropio(user.organizationId, warehouseId);

    if (archivar) {
      const vaciar = await puedeVaciarseElAlmacen(user.organizationId, warehouseId);
      if (vaciar.error) throw new Error(`No se puede apagar ${almacen.name}. ${vaciar.error}`);
    }

    const hechas = await prisma.warehouse.updateMany({
      where: { id: warehouseId, organizationId: user.organizationId },
      data: { archivedAt: archivar ? new Date() : null },
    });
    if (hechas.count === 0) throw new Error("Ese almacen no existe en este negocio.");

    if (archivar) {
      // Nadie puede quedar apuntando por omision a un almacen apagado.
      await prisma.sucursal.updateMany({
        where: { organizationId: user.organizationId, defaultWarehouseId: warehouseId },
        data: { defaultWarehouseId: null },
      });
    }

    revalidatePath("/settings/almacenes");
    return {};
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo guardar." };
  }
}
