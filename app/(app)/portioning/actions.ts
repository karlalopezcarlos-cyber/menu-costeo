"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import Decimal from "decimal.js";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { exigirPeriodoAbierto, revisarPeriodoAbierto } from "@/lib/cierres";
import { computeTransformation, TransformationError } from "@/lib/transformations";
import { loadTransformationProducts, loadTransformationMezclas } from "@/lib/transformation-options";
import { planDeMezcla } from "@/lib/transformaciones/mezclas";
import { leerOrigen, type OrigenDeCaptura } from "@/lib/transformaciones/origen";
import { formatPortioningFolio } from "@/lib/portioning/query";
import { armarSalidas, filasConDatos } from "@/lib/portioning/captura";
import { editarTransformacion, recostearSalidas } from "@/lib/portioning/editar";
import { almacenAlGuardar } from "@/lib/almacenes/captura";
import { anotarEnBitacora, fechaDeTransformacion } from "@/lib/portioning/bitacora";
import { recalcProductCostsForYield } from "@/lib/costing";
import type { UnitValue } from "@/lib/units";
import { almacenesVisibles } from "@/lib/almacenes/permiso";

export type TransformationState = { error?: string };

/**
 * Registra una transformacion: entra un producto, salen otros.
 *
 * Es el mismo movimiento para limpiar y para porcionar. Cada transformacion vale por si sola:
 * se puede porcionar el crudo directo o el ya limpio, segun lo que se haya hecho ese dia, y
 * nada obliga a que una cosa venga despues de la otra.
 *
 * Dos decisiones que son el corazon de esto:
 * - **No hay tope.** Si salieron mas porciones de las que "deberian", se guarda igual: el
 *   producto pudo venir de dos cajas o la bascula pudo estar mal. El costo se reparte entre lo
 *   que de verdad salio, que es lo unico que se sabe con certeza.
 * - **No se toca el producto que entro.** Un mal corte ya no le reescribe el rendimiento al
 *   camaron ni recostea sus compras pasadas. El rendimiento real queda guardado en el evento, y
 *   llevarlo al catalogo es una decision aparte (aplicarRendimientoAlCatalogo).
 */
export async function createTransformation(
  _prevState: TransformationState | undefined,
  formData: FormData,
): Promise<TransformationState> {
  try {
    const user = await requireSucursalContext();

    const origenElegido = leerOrigen(String(formData.get("sourceProductId") ?? ""));
    const dateRaw = String(formData.get("date") ?? "").trim();
    const comment = String(formData.get("comment") ?? "").trim() || null;

    if (!origenElegido) return { error: "Elige que entro." };
    if (!dateRaw) return { error: "Captura la fecha." };
    await exigirPeriodoAbierto(user.sucursalId, dateRaw, "La transformacion");

    const initialQty = new Decimal(String(formData.get("initialQty") ?? "0") || "0");
    if (initialQty.lte(0)) return { error: "Lo que entro debe ser mayor a cero." };

    const catalogo = await loadTransformationProducts(user.organizationId, user.sucursalId);
    const porId = new Map(catalogo.map((p) => [p.id, p]));

    const mezclas =
      origenElegido.tipo === "mezcla"
        ? await loadTransformationMezclas(user.organizationId, user.sucursalId)
        : [];
    const mezcla =
      origenElegido.tipo === "mezcla"
        ? mezclas.find((m) => m.id === origenElegido.id)
        : undefined;
    const producto =
      origenElegido.tipo === "producto" ? porId.get(origenElegido.id) : undefined;

    if (origenElegido.tipo === "mezcla" && !mezcla) {
      return { error: "La mezcla que entro no existe o esta archivada." };
    }
    if (origenElegido.tipo === "producto" && !producto) {
      return { error: "El producto que entro no existe o esta archivado." };
    }

    const source: OrigenDeCaptura = mezcla
      ? {
          id: mezcla.id,
          name: mezcla.name,
          baseUnit: mezcla.baseUnit,
          baseUnitLabel: mezcla.baseUnitLabel,
        }
      : producto!;

    const capturadas = filasConDatos(
      formData.getAll("outputProductId").map((v) => String(v)),
      formData.getAll("outputQty").map((v) => String(v)),
      formData.getAll("outputRefQty").map((v) => String(v)),
    );

    const outputs = armarSalidas(porId, source, capturadas);

    // Etiqueta nada mas: si todo lo que salio se cuenta por porciones, es un porcionamiento.
    const esPorcionamiento = outputs.some((o) => porId.get(o.productId)?.portionQty);
    const fecha = new Date(`${dateRaw}T00:00:00.000Z`);

    // El almacen cubre los dos lados: el granel sale de ahi y las porciones entran ahi. Limpiar
    // camaron de la barra con producto de la cocina seria un traspaso, no una tablajeria.
    const almacen = await almacenAlGuardar(
      user.organizationId,
      user.sucursalId,
      String(formData.get("warehouseId") ?? "") || null,
      undefined,
      almacenesVisibles(user),
    );
    if (almacen.error) return { error: almacen.error };

    await prisma.$transaction(async (tx) => {
      // De donde sale la mezcla. Se resuelve DENTRO de la transaccion porque pregunta la
      // existencia, y entre leerla afuera y escribir aqui cabe otra captura que la mueva.
      const plan = mezcla
        ? await planDeMezcla(tx, {
            organizationId: user.organizationId,
            sucursalId: user.sucursalId,
            subRecipeId: mezcla.id,
            cantidad: initialQty,
            fecha: dateRaw,
            warehouseId: almacen.warehouseId ?? null,
            visibles: almacenesVisibles(user),
          })
        : null;

      // El costo que se congela: el del producto, o el promedio ponderado entre la mezcla que
      // ya estaba hecha y la que esta transformacion tuvo que producir.
      const costoDeEntrada = plan
        ? plan.costoPonderado
        : new Decimal(producto!.grossUnitCost);

      const calculo = computeTransformation(initialQty, costoDeEntrada, outputs);

      const org = await tx.organization.update({
        where: { id: user.organizationId },
        data: { nextPortioningFolio: { increment: 1 } },
        select: { nextPortioningFolio: true },
      });

      const folio = org.nextPortioningFolio - 1;

      const creada = await tx.portioningEntry.create({
        data: {
          organizationId: user.organizationId,
          sucursalId: user.sucursalId,
          warehouseId: almacen.warehouseId ?? null,
          folio,
          type: esPorcionamiento ? "PORTIONING" : "CLEANING",
          date: fecha,
          productId: mezcla ? null : source.id,
          subRecipeId: mezcla ? mezcla.id : null,
          initialQty: calculo.initialQty.toString(),
          unitCost: costoDeEntrada.toDecimalPlaces(6).toString(),
          // El rendimiento puede pasar de 100 cuando salio mas de lo capturado; la columna solo
          // guarda hasta 999.99, asi que se recorta para no tumbar el guardado por un tecleo.
          realYieldPct: Decimal.min(calculo.realYieldPct, 999.99).toFixed(2),
          // Con una sola salida se llenan tambien los campos viejos de limpieza: de ahi los lee
          // el kardex del producto que salio.
          outputProductId: calculo.outputs.length === 1 ? calculo.outputs[0].productId : null,
          outputQty: calculo.outputs.length === 1 ? calculo.outputs[0].qty.toString() : null,
          comment,
          createdByUserId: user.id,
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

      // El costo de cada producto que salio queda al dia con esta transformacion. Son productos
      // de proceso: nada mas los va a recalcular, porque no tienen compras de donde sacarlo.
      for (const o of calculo.outputs) {
        await tx.product.update({
          where: { id: o.productId },
          data: {
            currentUnitCost: o.unitCost.toDecimalPlaces(6).toString(),
            currentUnitCostUpdatedAt: fecha,
            isProcessed: true,
          },
        });
      }

      // La mezcla que faltaba se produce AQUI, y es esta produccion -no la transformacion- la
      // que descuenta molida y tocino. Cuelga de la transformacion, asi que si se borra, los
      // ingredientes vuelven solos.
      if (plan && mezcla && plan.aProducir.gt(0)) {
        const orgProd = await tx.organization.update({
          where: { id: user.organizationId },
          data: { nextProductionFolio: { increment: 1 } },
          select: { nextProductionFolio: true },
        });
        await tx.productionEntry.create({
          data: {
            organizationId: user.organizationId,
            sucursalId: user.sucursalId,
            warehouseId: almacen.warehouseId ?? null,
            folio: orgProd.nextProductionFolio - 1,
            subRecipeId: mezcla.id,
            date: fecha,
            quantity: plan.aProducir.toDecimalPlaces(4).toString(),
            unit: mezcla.baseUnit,
            unitCost: plan.costoDeHoy.toDecimalPlaces(6).toString(),
            comment: `Hecha al momento para la transformacion ${formatPortioningFolio(folio)}.`,
            portioningEntryId: creada.id,
            createdByUserId: user.id,
          },
        });
      }

      await anotarEnBitacora(tx, {
        organizationId: user.organizationId,
        sucursalId: user.sucursalId,
        folio,
        type: "REGISTRADA",
        message: `Registro ${fechaDeTransformacion(fecha)}: ${calculo.initialQty.toDecimalPlaces(3).toString()} ${source.baseUnitLabel} de ${source.name}.${
          plan && plan.aProducir.gt(0)
            ? ` Se hicieron ${plan.aProducir.toDecimalPlaces(3).toString()} ${source.baseUnitLabel} al momento${plan.deLaExistencia.gt(0) ? `, los otros ${plan.deLaExistencia.toDecimalPlaces(3).toString()} ya estaban hechos` : ""}.`
            : ""
        }`,
        createdByUserId: user.id,
      });
    });
  } catch (error) {
    if (error instanceof TransformationError) return { error: error.message };
    console.error("createTransformation error:", error);
    return {
      error: `No se pudo guardar la transformacion: ${error instanceof Error ? error.message.slice(0, 200) : "error desconocido"}`,
    };
  }

  revalidatePath("/portioning");
  revalidatePath("/products");
  revalidatePath("/recipes");
  redirect("/portioning");
}

/**
 * Lleva el rendimiento medido en una transformacion a la ficha del producto que entro.
 *
 * Es deliberado que esto sea un boton y no algo automatico: antes cada porcionamiento
 * reescribia el rendimiento del producto y recosteaba todas sus compras, asi que un mal corte
 * movia numeros de todo el historial. Ahora el dato se ve, y se aplica cuando quien sabe del
 * negocio decide que ese si es el rendimiento de verdad.
 */
export async function aplicarRendimientoAlCatalogo(entryId: string) {
  const user = await requireSucursalContext();

  const entry = await prisma.portioningEntry.findFirst({
    where: { id: entryId, organizationId: user.organizationId },
    include: { product: { select: { id: true, baseUnit: true } } },
  });
  if (!entry) throw new Error("Transformacion no encontrada.");

  // El rendimiento se guarda en la FICHA DEL PRODUCTO que entro, y una mezcla no tiene ficha:
  // su rendimiento es el de la receta (4 kg de limon rinden 1.72 L de jugo) y se corrige ahi,
  // no aqui. Escribirlo en otro lado seria inventar un dato.
  if (!entry.product) {
    throw new Error(
      "Esta transformacion partio de una mezcla. El rendimiento de una mezcla se ajusta en su receta, cambiando cuanto rinde.",
    );
  }

  const rendimiento = new Decimal(entry.realYieldPct.toString());
  if (rendimiento.lte(0) || rendimiento.gt(100)) {
    // Un rendimiento mayor a 100 significa que salio mas de lo que se capturo que entro: ese
    // dato no sirve como rendimiento del producto.
    throw new Error("Ese rendimiento no se puede usar en el catalogo: revisa lo que entro.");
  }

  await prisma.product.update({
    where: { id: entry.product.id },
    data: { yieldPercentage: rendimiento.toFixed(2) },
  });
  await recalcProductCostsForYield(
    entry.product.id,
    entry.product.baseUnit as UnitValue,
    rendimiento,
  );

  // Esta es la accion mas cara de la pantalla --recostea todas las compras del producto-- y
  // hasta hoy no dejaba rastro de quien la apreto.
  await anotarEnBitacora(prisma, {
    organizationId: entry.organizationId,
    sucursalId: entry.sucursalId,
    folio: entry.folio,
    type: "RENDIMIENTO_APLICADO",
    message: `Llevo el rendimiento de ${rendimiento.toFixed(2)}% a la ficha del producto, lo que recosteo sus compras.`,
    createdByUserId: user.id,
  });

  revalidatePath("/portioning");
  revalidatePath("/products");
  revalidatePath("/recipes");
}

/**
 * Borra una transformacion.
 *
 * Lo delicado no es borrar el registro, es el costo que dejo: cada producto que salio se quedo
 * con el costo que esta transformacion le puso. Al borrarla hay que devolverle el costo que le
 * corresponde, que es el de su transformacion anterior; si no queda ninguna, se deja en cero
 * porque ya no hay de donde sacarlo —un producto de proceso no tiene compras—.
 */
export async function deleteTransformation(entryId: string): Promise<{ error?: string }> {
  const user = await requireSucursalContext();

  const entry = await prisma.portioningEntry.findFirst({
    where: { id: entryId, sucursalId: user.sucursalId },
    include: { outputs: { select: { productId: true } } },
  });
  if (!entry) return { error: "Transformacion no encontrada." };

  const cerrado = await revisarPeriodoAbierto(user.sucursalId, entry.date, "Esa transformacion");
  if (cerrado) return { error: cerrado };

  const afectados = [
    ...entry.outputs.map((o) => o.productId).filter((id): id is string => Boolean(id)),
    ...(entry.outputProductId ? [entry.outputProductId] : []),
  ];

  await prisma.portioningEntry.delete({ where: { id: entry.id } });

  await recostearSalidas(prisma, user.sucursalId, afectados);

  // La anotacion va despues de borrar y sobrevive al borrado, porque no cuelga de la
  // transformacion sino del folio: que POR-0057 existio y alguien lo quito es justo lo que
  // hay que poder ver cuando el costo de una porcion cambia sin explicacion.
  await anotarEnBitacora(prisma, {
    organizationId: user.organizationId,
    sucursalId: user.sucursalId,
    folio: entry.folio,
    type: "BORRADA",
    message: `Borro la transformacion del ${fechaDeTransformacion(entry.date)}.`,
    createdByUserId: user.id,
  });

  revalidatePath("/portioning");
  revalidatePath("/products");
  revalidatePath("/recipes");
  revalidatePath("/inventory");
  revalidatePath("/audit");
  return {};
}

/**
 * Corrige una transformacion ya guardada.
 *
 * El trabajo de verdad esta en lib/portioning/editar.ts, que recibe la transaccion de fuera
 * para poder probarse contra la base y deshacerse. Aqui nada mas se juntan los datos de la
 * pantalla y se decide a donde mandar a la persona al terminar.
 */
export async function updateTransformation(
  entryId: string,
  _prevState: TransformationState | undefined,
  formData: FormData,
): Promise<TransformationState> {
  let folio: number | undefined;
  try {
    const user = await requireSucursalContext();
    const catalogo = await loadTransformationProducts(user.organizationId, user.sucursalId);

    const almacen = await almacenAlGuardar(
      user.organizationId,
      user.sucursalId,
      String(formData.get("warehouseId") ?? "") || null,
      undefined,
      almacenesVisibles(user),
    );
    if (almacen.error) return { error: almacen.error };

    const resultado = await prisma.$transaction((tx) =>
      editarTransformacion(
        tx,
        { userId: user.id, organizationId: user.organizationId, sucursalId: user.sucursalId },
        entryId,
        catalogo,
        {
          dateRaw: String(formData.get("date") ?? "").trim(),
          sourceProductId: String(formData.get("sourceProductId") ?? "").trim(),
          initialQty: String(formData.get("initialQty") ?? "0"),
          comment: String(formData.get("comment") ?? "").trim() || null,
          warehouseId: almacen.warehouseId ?? null,
          filas: filasConDatos(
            formData.getAll("outputProductId").map((v) => String(v)),
            formData.getAll("outputQty").map((v) => String(v)),
            formData.getAll("outputRefQty").map((v) => String(v)),
          ),
        },
      ),
    );

    if (resultado.error) return { error: resultado.error };
    folio = resultado.folio;
  } catch (error) {
    if (error instanceof TransformationError) return { error: error.message };
    console.error("updateTransformation error:", error);
    return {
      error: `No se pudo guardar la correccion: ${error instanceof Error ? error.message.slice(0, 200) : "error desconocido"}`,
    };
  }

  revalidatePath("/portioning");
  revalidatePath(`/portioning/${folio}`);
  revalidatePath("/products");
  revalidatePath("/recipes");
  revalidatePath("/inventory");
  revalidatePath("/audit");
  redirect("/portioning");
}
