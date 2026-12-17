/**
 * ¿De verdad se queda quieto el pasado?
 *
 * Fondo no guarda lo que descontó cada venta: lo recalcula con la receta de hoy cada vez que
 * alguien abre una pantalla. RecipeSnapshot es lo que le pone un tope hacia atras. Esta prueba
 * comprueba la regla entera contra la base de verdad:
 *
 *   - una venta ANTERIOR a la fecha de la foto se descuenta con la receta vieja
 *   - una venta DEL DIA de la fecha, o posterior, con la receta nueva
 *   - sin fecha, la receta de hoy (que es como se comporto Fondo siempre)
 *   - un grafo cargado SIN historial ignora las fotos: las pantallas que preguntan por hoy no
 *     pagan el pasado ni cambian de comportamiento
 *   - varias fotos encimadas resuelven cada una su tramo
 *   - dos fotos del mismo dia: manda la mas vieja, que es la receta con la que se vendio
 *
 * Escribe en recipe_snapshots y lo borra al final, pase lo que pase. No toca ninguna receta,
 * ninguna venta ni ningun inventario.
 *
 *   npx --no-install tsx --env-file=.env scripts/prueba-fotos-de-receta.ts
 */
import { prisma } from "../lib/prisma";
import { loadOrgRecipeGraph, getRecipeUsagePerUnit, getRecipeCost } from "../lib/costing";
import type Decimal from "decimal.js";

const fallas: string[] = [];
let comprobaciones = 0;

function revisar(queSeComprobaba: string, pasa: boolean, detalle = "") {
  comprobaciones++;
  if (pasa) {
    console.log(`  ok   ${queSeComprobaba}`);
  } else {
    console.log(`  FALLA ${queSeComprobaba}${detalle ? ` — ${detalle}` : ""}`);
    fallas.push(queSeComprobaba);
  }
}

const dia = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

/** Suma de todas las cantidades de un consumo, para comparar de un vistazo. */
function total(mapa: Map<string, Decimal>): number {
  let suma = 0;
  for (const v of mapa.values()) suma += v.toNumber();
  return suma;
}

function consumoTotal(recipeId: string, graph: Parameters<typeof getRecipeUsagePerUnit>[1], fecha?: Date) {
  const usage = getRecipeUsagePerUnit(recipeId, graph, fecha);
  return total(usage.products) + total(usage.subRecipes);
}

async function main() {
  const creadas: string[] = [];

  try {
    // --- Elegir una receta real con ingredientes de producto -----------------------------
    const receta = await prisma.recipe.findFirst({
      where: {
        archivedAt: null,
        items: { some: { productId: { not: null } } },
      },
      select: {
        id: true,
        name: true,
        organizationId: true,
        sucursalId: true,
        items: {
          select: {
            productId: true,
            subRecipeId: true,
            quantity: true,
            unit: true,
            product: { select: { baseUnit: true } },
          },
        },
      },
      orderBy: { createdAt: "asc" },
    });

    if (!receta) {
      console.log("No hay ninguna receta con ingredientes. No se puede probar.");
      return;
    }

    const { id: recipeId, organizationId, sucursalId } = receta;
    console.log(`Receta de prueba: ${receta.name} (${receta.items.length} ingredientes)\n`);

    const grafoHoy = await loadOrgRecipeGraph(organizationId, sucursalId);
    const consumoHoy = consumoTotal(recipeId, grafoHoy);
    const costoHoy = getRecipeCost(recipeId, grafoHoy).toNumber();

    if (consumoHoy <= 0) {
      console.log("La receta elegida no consume nada medible. No se puede comparar.");
      return;
    }

    const fotoCon = (factor: number) =>
      receta.items.map((item) => ({
        productId: item.productId,
        subRecipeId: item.subRecipeId,
        quantity: item.quantity.times(factor).toString(),
        unit: item.unit,
        baseUnit: item.product?.baseUnit ?? null,
      }));

    const crearFoto = async (hasta: string, factor: number) => {
      const foto = await prisma.recipeSnapshot.create({
        data: {
          organizationId,
          recipeId,
          vigenteHasta: dia(hasta),
          items: fotoCon(factor),
        },
        select: { id: true },
      });
      creadas.push(foto.id);
      return foto.id;
    };

    // --- Una sola foto -------------------------------------------------------------------
    console.log("Una foto, vigente hasta el 15/06/2027, con el doble de cada ingrediente:");
    await crearFoto("2027-06-15", 2);

    const grafo1 = await loadOrgRecipeGraph(organizationId, sucursalId, { conHistorial: true });
    const casi = (a: number, b: number) => Math.abs(a - b) < Math.max(1e-9, Math.abs(b) * 1e-9);

    revisar(
      "una venta ANTERIOR a la fecha usa la receta vieja (el doble)",
      casi(consumoTotal(recipeId, grafo1, dia("2027-06-14")), consumoHoy * 2),
      `dio ${consumoTotal(recipeId, grafo1, dia("2027-06-14"))}, se esperaba ${consumoHoy * 2}`,
    );
    revisar(
      "una venta DEL DIA de la fecha ya usa la receta nueva",
      casi(consumoTotal(recipeId, grafo1, dia("2027-06-15")), consumoHoy),
    );
    revisar(
      "una venta posterior usa la receta nueva",
      casi(consumoTotal(recipeId, grafo1, dia("2027-12-31")), consumoHoy),
    );
    revisar("sin fecha se sigue usando la receta de hoy", casi(consumoTotal(recipeId, grafo1), consumoHoy));

    if (costoHoy > 0) {
      revisar(
        "el costo teorico de una venta vieja tambien usa la receta vieja",
        casi(getRecipeCost(recipeId, grafo1, new Map(), dia("2027-06-14")).toNumber(), costoHoy * 2),
      );
      revisar(
        "el costo teorico de una venta nueva no se mueve",
        casi(getRecipeCost(recipeId, grafo1, new Map(), dia("2027-06-15")).toNumber(), costoHoy),
      );
      revisar(
        "el memo no revuelve fechas: pedir las dos con el mismo memo da numeros distintos",
        (() => {
          const memo = new Map();
          const viejo = getRecipeCost(recipeId, grafo1, memo, dia("2027-06-14")).toNumber();
          const nuevo = getRecipeCost(recipeId, grafo1, memo, dia("2027-06-15")).toNumber();
          return casi(viejo, costoHoy * 2) && casi(nuevo, costoHoy);
        })(),
      );
    } else {
      console.log("  (se salta el costo: esta receta no tiene costo calculable)");
    }

    // --- Sin historial, el comportamiento de siempre --------------------------------------
    const grafoSinHistorial = await loadOrgRecipeGraph(organizationId, sucursalId);
    revisar(
      "un grafo cargado SIN historial ignora las fotos (las pantallas de hoy no cambian)",
      casi(consumoTotal(recipeId, grafoSinHistorial, dia("2027-06-14")), consumoHoy),
    );

    // --- Dos fotos encimadas ---------------------------------------------------------------
    console.log("\nSegunda foto, vigente hasta el 15/09/2027, con el triple:");
    await crearFoto("2027-09-15", 3);
    const grafo2 = await loadOrgRecipeGraph(organizationId, sucursalId, { conHistorial: true });

    revisar(
      "antes de la primera fecha manda la primera foto (el doble)",
      casi(consumoTotal(recipeId, grafo2, dia("2027-06-14")), consumoHoy * 2),
    );
    revisar(
      "entre las dos fechas manda la segunda foto (el triple)",
      casi(consumoTotal(recipeId, grafo2, dia("2027-08-01")), consumoHoy * 3),
      `dio ${consumoTotal(recipeId, grafo2, dia("2027-08-01"))}, se esperaba ${consumoHoy * 3}`,
    );
    revisar(
      "despues de la ultima fecha manda la receta de hoy",
      casi(consumoTotal(recipeId, grafo2, dia("2027-10-01")), consumoHoy),
    );

    // --- Empate el mismo dia ---------------------------------------------------------------
    console.log("\nTercera foto, el MISMO dia que la primera, con el quintuple:");
    await crearFoto("2027-06-15", 5);
    const grafo3 = await loadOrgRecipeGraph(organizationId, sucursalId, { conHistorial: true });
    revisar(
      "con dos fotos del mismo dia manda la mas vieja (el doble, no el quintuple)",
      casi(consumoTotal(recipeId, grafo3, dia("2027-06-14")), consumoHoy * 2),
      `dio ${consumoTotal(recipeId, grafo3, dia("2027-06-14"))}, se esperaba ${consumoHoy * 2}`,
    );

    // --- Que la foto no se filtre a otras recetas ------------------------------------------
    const otra = await prisma.recipe.findFirst({
      where: { organizationId, archivedAt: null, id: { not: recipeId }, items: { some: {} } },
      select: { id: true },
    });
    if (otra) {
      revisar(
        "la foto no toca a las demas recetas del negocio",
        casi(
          consumoTotal(otra.id, grafo3, dia("2027-06-14")),
          consumoTotal(otra.id, grafoHoy),
        ),
      );
    }
  } finally {
    if (creadas.length > 0) {
      const { count } = await prisma.recipeSnapshot.deleteMany({ where: { id: { in: creadas } } });
      console.log(`\nSe borraron las ${count} fotos de prueba (se crearon ${creadas.length}).`);
      if (count !== creadas.length) {
        console.log("  OJO: quedaron fotos de prueba sin borrar. Ids: " + creadas.join(", "));
      }
    }
    await prisma.$disconnect();
  }

  console.log(`\n${comprobaciones} comprobaciones, ${fallas.length} fallas.`);
  if (fallas.length > 0) {
    for (const f of fallas) console.log(`  - ${f}`);
    process.exitCode = 1;
  }
}

main();
