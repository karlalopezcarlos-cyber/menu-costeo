import Decimal from "decimal.js";
import { prisma } from "@/lib/prisma";
import { revisarPeriodoAbierto } from "@/lib/cierres";
import {
  computeTransformation,
  TransformationError,
  type TransformationProduct,
} from "@/lib/transformations";
import { armarSalidas, type FilaCapturada } from "@/lib/portioning/captura";
import { anotarEnBitacora, describirCambios, fechaDeTransformacion } from "@/lib/portioning/bitacora";
import type { Prisma } from "@/generated/prisma/client";

export type Cliente = Prisma.TransactionClient | typeof prisma;

export type Quien = {
  userId: string | null;
  organizationId: string;
  sucursalId: string;
};

export type DatosDeEdicion = {
  dateRaw: string;
  sourceProductId: string;
  initialQty: string;
  comment: string | null;
  filas: FilaCapturada[];
  /** El almacen ya resuelto y validado por quien llama. `undefined` lo deja como estaba. */
  warehouseId?: string | null;
};

/**
 * Devuelve a cada producto de proceso el costo que de verdad le toca hoy.
 *
 * Es la pieza delicada de borrar y de corregir una tablajeria, y por eso vive en un solo lugar:
 * el producto que salio se quedo con el costo que le puso ESTA transformacion, y al moverla hay
 * que volver a preguntarle al historial cual es el bueno. El bueno es el de su transformacion
 * mas reciente que siga existiendo; si no queda ninguna, cero, porque un producto de proceso no
 * tiene compras de donde sacarlo.
 *
 * Ojo con el orden: se ordena por fecha y luego por cuando se capturo, para que dos
 * transformaciones del mismo dia no dejen el costo al azar.
 */
export async function recostearSalidas(
  cliente: Cliente,
  sucursalId: string,
  productIds: string[],
): Promise<void> {
  for (const productId of [...new Set(productIds)]) {
    const anterior = await cliente.portioningOutput.findFirst({
      where: { productId, portioningEntry: { sucursalId } },
      orderBy: [
        { portioningEntry: { date: "desc" } },
        { portioningEntry: { createdAt: "desc" } },
      ],
      select: { realUnitCost: true, portioningEntry: { select: { date: true } } },
    });

    await cliente.product.update({
      where: { id: productId },
      data: anterior
        ? {
            currentUnitCost: anterior.realUnitCost.toString(),
            currentUnitCostUpdatedAt: anterior.portioningEntry.date,
          }
        : { currentUnitCost: "0", currentUnitCostUpdatedAt: null },
    });
  }
}

function cantidad(valor: Decimal.Value): string {
  return new Decimal(valor).toDecimalPlaces(3).toString();
}

/** "2.8 KG de ZANAHORIA LIMPIA · 213 PZA de ALITA", para poder comparar antes y despues. */
function describirSalidas(
  salidas: { productId: string; qty: Decimal.Value }[],
  porId: Map<string, TransformationProduct>,
): string {
  return salidas
    .map((s) => {
      const producto = porId.get(s.productId);
      const unidad = producto?.baseUnitLabel ?? "";
      const nombre = producto?.name ?? "un producto que ya no esta";
      return `${cantidad(s.qty)}${unidad ? ` ${unidad}` : ""} de ${nombre}`;
    })
    .join(" · ");
}

/**
 * Corrige una tablajeria ya guardada.
 *
 * Recibe la transaccion de fuera a proposito, para poder probarla contra la base de verdad y
 * deshacerla despues.
 *
 * Tres cosas que no son obvias y que son el motivo de que esto no sea "borrar y volver a
 * crear":
 *
 * - **El folio no cambia.** Es el numero que alguien ya anoto en un papel o le dicto a otro.
 * - **El costo de lo que entro no se vuelve a tomar del catalogo** si el producto es el mismo.
 *   Estaba congelado para que el historico no se moviera al subir el precio del insumo, y
 *   corregir un peso mal tecleado no es razon para revaluar una tanda de hace tres semanas. Si
 *   cambian el producto que entro, entonces si, porque el costo viejo era de otra cosa.
 * - **Se recostea la union de lo viejo y lo nuevo.** Si una salida se quita del renglon, ese
 *   producto se queda con un costo que ya nadie sostiene y hay que devolverselo.
 */
export async function editarTransformacion(
  cliente: Cliente,
  quien: Quien,
  entryId: string,
  catalogo: TransformationProduct[],
  datos: DatosDeEdicion,
): Promise<{ error?: string; folio?: number; cambios?: string }> {
  const entry = await cliente.portioningEntry.findFirst({
    where: { id: entryId, sucursalId: quien.sucursalId },
    include: { outputs: { orderBy: { sortOrder: "asc" } } },
  });
  if (!entry) return { error: "Transformacion no encontrada." };

  // Las transformaciones viejas guardaban la salida como receta, no como producto. Esa captura
  // no cabe en esta pantalla, y guardarla desde aqui la perderia en silencio.
  if (entry.outputs.some((o) => !o.productId || o.qty === null)) {
    return {
      error:
        "Esta transformacion es de las viejas, cuando lo que salia se guardaba como receta. No se puede corregir desde aqui sin perder lo capturado: borrala y vuelve a capturarla.",
    };
  }

  // Una transformacion que partio de una MEZCLA no se corrige desde aqui, y la razon no es que
  // falte pantalla: al reeditarla habria que volver a repartir entre "lo que ya habia hecho" y
  // "lo que hay que producir", y para eso se pregunta la existencia de la mezcla a esa fecha...
  // existencia que YA trae restado el consumo de esta misma transformacion y sumada la
  // produccion que ella hizo. Repartir sobre ese numero descuenta de mas, en silencio y en el
  // inventario de alguien que vende. Borrarla si es seguro: la produccion al vuelo cuelga de
  // ella y se va con ella, y al recapturar el reparto se hace sobre una existencia limpia.
  if (entry.subRecipeId) {
    return {
      error:
        "Esta transformacion partio de una mezcla. Para corregirla, borrala y vuelve a capturarla: asi la produccion que se hizo sola se deshace y se vuelve a calcular bien lo que sale de lo que ya habia hecho.",
    };
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(datos.dateRaw)) return { error: "Captura la fecha." };
  const fecha = new Date(`${datos.dateRaw}T00:00:00.000Z`);
  if (Number.isNaN(fecha.getTime())) return { error: "Esa fecha no se entiende." };

  // Las dos fechas: no se puede sacar una transformacion de un periodo cerrado ni meterla a uno.
  const cerrado = await revisarPeriodoAbierto(
    quien.sucursalId,
    [entry.date, fecha],
    "Esa transformacion",
    cliente,
  );
  if (cerrado) return { error: cerrado };

  const porId = new Map(catalogo.map((p) => [p.id, p]));
  const source = porId.get(datos.sourceProductId);
  if (!source) return { error: "El producto que entro no existe o esta archivado." };

  let initialQty: Decimal;
  try {
    initialQty = new Decimal(datos.initialQty || "0");
  } catch {
    return { error: "Lo que entro no es un numero." };
  }
  if (initialQty.lte(0)) return { error: "Lo que entro debe ser mayor a cero." };

  // El costo de lo que entro se queda congelado mientras sea el mismo producto.
  const mismoOrigen = entry.productId !== null && entry.productId === source.id;
  const unitCost = mismoOrigen
    ? new Decimal(entry.unitCost.toString())
    : new Decimal(source.grossUnitCost);

  let calculo;
  try {
    calculo = computeTransformation(initialQty, unitCost, armarSalidas(porId, source, datos.filas));
  } catch (error) {
    if (error instanceof TransformationError) return { error: error.message };
    throw error;
  }

  // Lo de antes, para la bitacora: se arma aqui, antes de pisarlo.
  const origenAntes = entry.productId ? porId.get(entry.productId) : undefined;
  const salidasViejas = entry.outputs.flatMap((o) =>
    o.productId && o.qty !== null ? [{ productId: o.productId, qty: o.qty.toString() }] : [],
  );
  const cambios = describirCambios([
    {
      campo: "Fecha",
      antes: fechaDeTransformacion(entry.date),
      despues: fechaDeTransformacion(fecha),
    },
    {
      campo: "Que entro",
      antes: origenAntes?.name ?? "un producto que ya no esta",
      despues: source.name,
    },
    {
      campo: "Cuanto entro",
      antes: `${cantidad(entry.initialQty.toString())} ${origenAntes?.baseUnitLabel ?? ""}`.trim(),
      despues: `${cantidad(initialQty)} ${source.baseUnitLabel}`.trim(),
    },
    {
      campo: "Que salio",
      antes: describirSalidas(salidasViejas, porId),
      despues: describirSalidas(
        calculo.outputs.map((o) => ({ productId: o.productId, qty: o.qty })),
        porId,
      ),
    },
    { campo: "Comentario", antes: entry.comment ?? "", despues: datos.comment ?? "" },
  ]);

  // Nada cambio: no se toca la base ni se ensucia la bitacora con un renglon vacio.
  if (!cambios) return { folio: entry.folio, cambios: undefined };

  const esPorcionamiento = calculo.outputs.some((o) => porId.get(o.productId)?.portionQty);

  await cliente.portioningOutput.deleteMany({ where: { portioningEntryId: entry.id } });
  await cliente.portioningEntry.update({
    where: { id: entry.id },
    data: {
      type: esPorcionamiento ? "PORTIONING" : "CLEANING",
      date: fecha,
      productId: source.id,
      // Solo se toca si quien llama mando uno: asi una correccion de pesos no mueve de lugar
      // la tanda sin querer.
      ...(datos.warehouseId === undefined ? {} : { warehouseId: datos.warehouseId }),
      initialQty: calculo.initialQty.toString(),
      unitCost: unitCost.toDecimalPlaces(6).toString(),
      // El rendimiento puede pasar de 100 cuando salio mas de lo capturado; la columna solo
      // guarda hasta 999.99, asi que se recorta para no tumbar el guardado por un tecleo.
      realYieldPct: Decimal.min(calculo.realYieldPct, 999.99).toFixed(2),
      outputProductId: calculo.outputs.length === 1 ? calculo.outputs[0].productId : null,
      outputQty: calculo.outputs.length === 1 ? calculo.outputs[0].qty.toString() : null,
      comment: datos.comment,
      outputs: {
        create: calculo.outputs.map((o, index) => ({
          productId: o.productId,
          qty: o.qty.toString(),
          refQtyPerUnit: o.refQtyPerUnit.toDecimalPlaces(6).toString(),
          extraCostPerUnit: o.extraCostPerUnit.toDecimalPlaces(6).toString(),
          realUnitCost: o.unitCost.toDecimalPlaces(6).toString(),
          sortOrder: index,
        })),
      },
    },
  });

  // Los que salian antes y ya no, mas los que salen ahora: a todos hay que volver a decirles
  // cuanto cuestan, porque esta transformacion dejo de sostener el costo de unos y cambio el
  // de otros.
  await recostearSalidas(cliente, quien.sucursalId, [
    ...salidasViejas.map((o) => o.productId),
    ...(entry.outputProductId ? [entry.outputProductId] : []),
    ...calculo.outputs.map((o) => o.productId),
  ]);

  await anotarEnBitacora(cliente, {
    organizationId: quien.organizationId,
    sucursalId: quien.sucursalId,
    folio: entry.folio,
    type: "EDITADA",
    message: cambios,
    createdByUserId: quien.userId,
  });

  return { folio: entry.folio, cambios };
}
