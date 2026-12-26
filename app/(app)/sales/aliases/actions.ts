"use server";

import { revalidatePath } from "next/cache";
import Decimal from "decimal.js";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { recomputeDailySale } from "@/lib/import-processing";
import { exigirDiasSinDeposito } from "@/lib/cuentas/deposito";
import { candadoDeSucursal, caeEnPeriodoCerrado, exigirPeriodoAbierto } from "@/lib/cierres";
import { tamizDeAlmacenesDeLaVenta } from "@/lib/almacenes/captura";

/**
 * Una vinculacion de venta amarra el nombre que escupe el punto de venta ("AFFOGATO ESP.") con
 * el platillo del sistema. Se crea al importar y manda en todas las importaciones siguientes:
 * por eso tiene que poder corregirse. Antes, un nombre mal vinculado seguia mandando ventas al
 * platillo equivocado para siempre, y la unica salida era no volver a usar ese nombre.
 */
async function getAlias(aliasId: string, sucursalId: string) {
  const alias = await prisma.dishAlias.findFirst({ where: { id: aliasId, sucursalId } });
  if (!alias) throw new Error("Vinculacion no encontrada.");
  return alias;
}

/**
 * Cambia el platillo de una vinculacion.
 *
 * `moverVentas` decide que pasa con lo ya importado con ese nombre. Mover reconstruye las ventas
 * desde los renglones del archivo original, que son el unico lugar donde queda registrado cuanto
 * vendio CADA nombre: la venta diaria solo guarda el total por platillo.
 */
export async function updateAliasRecipe(
  aliasId: string,
  recipeId: string,
  moverVentas: boolean,
): Promise<{ error?: string }> {
  // Devuelve el error en vez de aventarlo: mover un nombre cuyas ventas caen en un periodo
  // cerrado es un caso normal, y Next.js tapa en produccion el texto de lo que se avienta.
  try {
    const user = await requireSucursalContext();
    const alias = await getAlias(aliasId, user.sucursalId);

    if (!recipeId) throw new Error("Elige el platillo al que se vincula.");
    const recipe = await prisma.recipe.findFirst({
      where: { id: recipeId, organizationId: user.organizationId, archivedAt: null },
      select: { id: true },
    });
    if (!recipe) throw new Error("Platillo no encontrado.");

    const anterior = alias.recipeId;

    await prisma.dishAlias.update({
      where: { id: alias.id },
      data: { recipeId: recipe.id, ignored: false },
    });

    if (moverVentas) {
      // Las fechas se sacan ANTES de reapuntar los renglones, para saber que dias hay que rearmar
      // en los dos platillos: el nuevo y el que se queda sin esas ventas.
      const fechas = await prisma.importRow.findMany({
        where: {
          normalizedName: alias.normalizedName,
          status: "MATCHED",
          date: { not: null },
          importBatch: { sucursalId: user.sucursalId },
        },
        select: { date: true },
        distinct: ["date"],
      });

      // Mover un nombre a otro platillo rearma las ventas de TODOS los dias en que aparecio. Si
      // alguno cae en un periodo cerrado se rechaza completo: a medias dejaria el nombre apuntando
      // al platillo nuevo y las ventas viejas en el anterior, que es peor que no haberlo movido.
      await exigirPeriodoAbierto(
        user.sucursalId,
        fechas.map((f) => f.date).filter((d): d is Date => d !== null),
        "Una de las ventas de ese nombre",
      );

      await prisma.importRow.updateMany({
        where: {
          normalizedName: alias.normalizedName,
          status: "MATCHED",
          importBatch: { sucursalId: user.sucursalId },
        },
        data: { matchedRecipeId: recipe.id },
      });

      // Rearmar cada dia desde los renglones deja todo cuadrado solo: el platillo nuevo suma lo
      // que le llega, y el anterior se queda con lo que le siga entrando de otros nombres, o sin
      // venta si ya no le entra nada.
      for (const { date } of fechas) {
        if (!date) continue;
        await recomputeDailySale(user.organizationId, user.sucursalId, recipe.id, date);
        if (anterior && anterior !== recipe.id) {
          await recomputeDailySale(user.organizationId, user.sucursalId, anterior, date);
        }
      }
    }

    revalidatePath("/sales/aliases");
    revalidatePath("/sales");
    return {};
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo guardar el cambio." };
  }
}

/** Marca un nombre como "nunca es un platillo" (propinas, descuentos) o lo regresa a la lista. */
export async function setAliasIgnored(aliasId: string, ignored: boolean) {
  const user = await requireSucursalContext();
  const alias = await getAlias(aliasId, user.sucursalId);

  await prisma.dishAlias.update({
    where: { id: alias.id },
    data: { ignored, ...(ignored ? { recipeId: null } : {}) },
  });

  revalidatePath("/sales/aliases");
}

/**
 * Borra la vinculacion. Las ventas ya importadas no se tocan: la proxima importacion va a
 * volver a preguntar que hacer con ese nombre.
 */
export async function deleteAlias(aliasId: string) {
  const user = await requireSucursalContext();
  const alias = await getAlias(aliasId, user.sucursalId);

  await prisma.dishAlias.delete({ where: { id: alias.id } });

  revalidatePath("/sales/aliases");
}

/**
 * Rearma de una vez todas las ventas importadas de la sucursal.
 *
 * Sirve para reparar lo que ya se importo cuando dos nombres caian en el mismo platillo el mismo
 * dia: antes el segundo pisaba al primero y esas ventas se perdieron. Esto las devuelve sumando
 * los renglones de los archivos originales, que si quedaron guardados.
 *
 * Se hace en memoria y de corrido —una lectura, escrituras por lotes— porque recalcular dia por
 * dia con una consulta cada uno no aguanta un ano de ventas.
 */
export async function recomputeAllImportedSales(): Promise<{
  revisados: number;
  corregidos: number;
  /// Dias que quedaron fuera por caer en un periodo ya cerrado.
  omitidos: number;
}> {
  const user = await requireSucursalContext();

  const filas = await prisma.importRow.findMany({
    where: {
      status: "MATCHED",
      date: { not: null },
      matchedRecipeId: { not: null },
      importBatch: { sucursalId: user.sucursalId },
    },
    select: {
      matchedRecipeId: true,
      date: true,
      quantitySold: true,
      unitPrice: true,
      importBatchId: true,
      importBatch: { select: { createdAt: true } },
    },
  });

  type Acumulado = {
    recipeId: string;
    date: Date;
    batchId: string;
    batchCreatedAt: Date;
    cantidad: Decimal;
    dinero: Decimal;
  };
  const porPlatilloYDia = new Map<string, Acumulado>();

  for (const fila of filas) {
    const recipeId = fila.matchedRecipeId!;
    const date = fila.date!;
    const clave = `${recipeId}|${date.toISOString()}`;
    const qty = new Decimal(fila.quantitySold.toString());
    const dinero = qty.times(new Decimal(fila.unitPrice.toString()));
    const actual = porPlatilloYDia.get(clave);

    if (!actual) {
      porPlatilloYDia.set(clave, {
        recipeId,
        date,
        batchId: fila.importBatchId,
        batchCreatedAt: fila.importBatch.createdAt,
        cantidad: qty,
        dinero,
      });
      continue;
    }

    // Misma regla que al importar: solo cuenta la importacion mas reciente que traiga ese dia.
    // Una mas nueva reemplaza lo acumulado; una mas vieja no se suma encima.
    if (fila.importBatch.createdAt > actual.batchCreatedAt) {
      actual.batchId = fila.importBatchId;
      actual.batchCreatedAt = fila.importBatch.createdAt;
      actual.cantidad = qty;
      actual.dinero = dinero;
    } else if (fila.importBatchId === actual.batchId) {
      actual.cantidad = actual.cantidad.plus(qty);
      actual.dinero = actual.dinero.plus(dinero);
    }
  }

  const existentes = await prisma.dailySale.findMany({
    where: { sucursalId: user.sucursalId, source: "import" },
    select: { id: true, recipeId: true, date: true, quantitySold: true, unitPrice: true },
  });
  const existentePorClave = new Map(
    existentes.map((v) => [`${v.recipeId}|${v.date.toISOString()}`, v]),
  );

  // El almacen de cada PLU, para congelarlo en las ventas que esto crea. Las que YA existen no
  // se tocan: su almacen es el que tenian el dia que se cargaron.
  const [recetasConAlmacen, tamizDeAlmacen] = await Promise.all([
    prisma.recipe.findMany({
      where: { organizationId: user.organizationId, warehouseId: { not: null } },
      select: { id: true, warehouseId: true },
    }),
    tamizDeAlmacenesDeLaVenta(user.organizationId, user.sucursalId),
  ]);
  const almacenPorReceta = new Map(recetasConAlmacen.map((r) => [r.id, r.warehouseId]));

  let porCrear: {
    organizationId: string;
    sucursalId: string;
    recipeId: string;
    warehouseId: string | null;
    date: Date;
    quantitySold: string;
    unitPrice: string;
    source: string;
    importBatchId: string;
  }[] = [];
  // La fecha va aqui aunque no se escriba: es lo que permite saltarse los dias ya cerrados.
  let porActualizar: {
    id: string;
    fecha: Date;
    quantitySold: string;
    unitPrice: string;
    importBatchId: string;
  }[] = [];

  for (const [clave, acumulado] of porPlatilloYDia) {
    const cantidad = acumulado.cantidad;
    const precio = cantidad.isZero()
      ? new Decimal(0)
      : acumulado.dinero.dividedBy(cantidad).toDecimalPlaces(2);
    const existente = existentePorClave.get(clave);

    if (!existente) {
      porCrear.push({
        organizationId: user.organizationId,
        sucursalId: user.sucursalId,
        recipeId: acumulado.recipeId,
        warehouseId: tamizDeAlmacen(almacenPorReceta.get(acumulado.recipeId)),
        date: acumulado.date,
        quantitySold: cantidad.toString(),
        unitPrice: precio.toString(),
        source: "import",
        importBatchId: acumulado.batchId,
      });
      continue;
    }

    const mismaCantidad = new Decimal(existente.quantitySold.toString()).equals(cantidad);
    const mismoPrecio = new Decimal(existente.unitPrice.toString()).equals(precio);
    if (mismaCantidad && mismoPrecio) continue;

    porActualizar.push({
      id: existente.id,
      fecha: acumulado.date,
      quantitySold: cantidad.toString(),
      unitPrice: precio.toString(),
      importBatchId: acumulado.batchId,
    });
  }

  // Los dias ya cerrados se SALTAN, no tumban el rearmado. Esto es una herramienta de
  // reparacion que barre todo el historial: si bastara un octubre cerrado para rechazarla
  // completa, dejaria de poder usarse para siempre, que es justo lo contrario de para lo que
  // esta. Se cuentan aparte y se dicen al final.
  const candado = await candadoDeSucursal(user.sucursalId);
  const diasOmitidos = new Set<string>();
  if (candado) {
    for (const dia of [...porCrear.map((v) => ({ date: v.date })), ...porActualizar.map((v) => ({ date: v.fecha }))].filter((v) =>
      caeEnPeriodoCerrado(v.date, candado),
    )) {
      diasOmitidos.add(dia.date.toISOString().slice(0, 10));
    }
    porCrear = porCrear.filter((v) => !caeEnPeriodoCerrado(v.date, candado));
    porActualizar = porActualizar.filter((v) => !caeEnPeriodoCerrado(v.fecha, candado));
  }

  // Igual que en la carga: todos los dias que esto va a mover se revisan antes de mover uno.
  await exigirDiasSinDeposito(prisma, {
    organizationId: user.organizationId,
    sucursalId: user.sucursalId,
    fechas: [...porCrear.map((v) => v.date), ...porActualizar.map((v) => v.fecha)],
  });

  if (porCrear.length > 0) {
    await prisma.dailySale.createMany({ data: porCrear, skipDuplicates: true });
  }

  const TAMANO_LOTE = 25;
  for (let i = 0; i < porActualizar.length; i += TAMANO_LOTE) {
    const lote = porActualizar.slice(i, i + TAMANO_LOTE);
    await prisma.$transaction(
      lote.map((v) =>
        prisma.dailySale.update({
          where: { id: v.id },
          data: {
            quantitySold: v.quantitySold,
            unitPrice: v.unitPrice,
            importBatchId: v.importBatchId,
          },
        }),
      ),
    );
  }

  revalidatePath("/sales");
  revalidatePath("/sales/aliases");

  return {
    revisados: porPlatilloYDia.size,
    corregidos: porCrear.length + porActualizar.length,
    omitidos: diasOmitidos.size,
  };
}
