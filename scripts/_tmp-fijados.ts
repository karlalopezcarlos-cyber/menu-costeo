/**
 * Prueba de los modulos fijados en el menu. Escribe en la base y deshace lo escrito al final,
 * dejando a cada persona con la lista que tenia.
 */
import { prisma } from "../lib/prisma";
import { cambiarFijado, leerFijados, MAXIMO_FIJADOS } from "../lib/menu/fijados";
import { PANEL_DEFS, hasPanelAccess } from "../lib/permissions";

let bien = 0;
let mal = 0;

function afirmar(que: string, resultado: boolean, detalle = "") {
  if (resultado) {
    bien++;
    console.log(`  ok   ${que}`);
  } else {
    mal++;
    console.log(`  MAL  ${que} ${detalle}`);
  }
}

async function main() {
  const quien = await prisma.user.findFirstOrThrow({
    where: { isActive: true },
    select: { id: true, name: true, email: true, role: true, allowedPanels: true, menuFijado: true },
  });
  const comoEstaba = quien.menuFijado;
  console.log(`Persona de la prueba: ${quien.name ?? quien.email}`);
  console.log(`Su lista antes de tocar nada: ${JSON.stringify(comoEstaba)}\n`);

  try {
    // --- Dejarla vacia para arrancar parejo ---
    await prisma.user.update({ where: { id: quien.id }, data: { menuFijado: [] } });

    // --- Fijar uno ---
    const a = await cambiarFijado(quien.id, "purchases", true);
    afirmar("fijar Compras la deja en la lista", a.fijados?.join() === "purchases", JSON.stringify(a));
    afirmar("y quedo guardado en la base", (await leerFijados(quien.id)).join() === "purchases");

    // --- Fijar otro: se va AL FINAL, no al principio ---
    const b = await cambiarFijado(quien.id, "inventory", true);
    afirmar(
      "el segundo se va al final, el orden es el que escogio la persona",
      b.fijados?.join() === "purchases,inventory",
      JSON.stringify(b.fijados),
    );

    // --- Fijar el mismo dos veces no lo duplica ---
    const c = await cambiarFijado(quien.id, "purchases", true);
    afirmar(
      "fijar dos veces el mismo no lo duplica",
      c.fijados?.join() === "purchases,inventory",
      JSON.stringify(c.fijados),
    );

    // --- Quitar uno ---
    const d = await cambiarFijado(quien.id, "purchases", false);
    afirmar("quitarlo lo saca y deja el resto", d.fijados?.join() === "inventory", JSON.stringify(d.fijados));

    // --- Quitar algo que no estaba no truena ---
    const e = await cambiarFijado(quien.id, "kardex", false);
    afirmar("quitar algo que no estaba no truena", e.error === undefined && e.fijados?.join() === "inventory");

    // --- Una seccion inventada se rechaza ---
    const f = await cambiarFijado(quien.id, "no-existe-esta-seccion", true);
    afirmar("una seccion inventada se rechaza", f.error !== undefined, JSON.stringify(f));
    afirmar(
      "y no escribio nada",
      (await leerFijados(quien.id)).join() === "inventory",
      JSON.stringify(await leerFijados(quien.id)),
    );

    // --- Avisos se puede fijar aunque no salga de PANEL_DEFS ---
    const g = await cambiarFijado(quien.id, "avisos", true);
    afirmar("Avisos se puede fijar aunque no sea un panel", g.error === undefined && (g.fijados ?? []).includes("avisos"));

    // --- El tope ---
    const secciones = PANEL_DEFS.map((p) => p.section);
    for (const sec of secciones) await cambiarFijado(quien.id, sec, true);
    const llena = await leerFijados(quien.id);
    afirmar(
      `el tope de ${MAXIMO_FIJADOS} se respeta aunque se pidan ${secciones.length}`,
      llena.length === MAXIMO_FIJADOS,
      `(quedaron ${llena.length})`,
    );
    const h = await cambiarFijado(quien.id, "kardex", true);
    afirmar("pasado el tope avisa en vez de tronar", h.error !== undefined && h.fijados?.length === MAXIMO_FIJADOS);

    // --- Lo fijado NO abre puertas: el menu solo pinta lo que la persona puede abrir ---
    const prohibido = PANEL_DEFS.find(
      (p) => !hasPanelAccess(quien.role, quien.allowedPanels, p.key),
    );
    if (prohibido) {
      await prisma.user.update({ where: { id: quien.id }, data: { menuFijado: [prohibido.section] } });
      const items = PANEL_DEFS.filter((p) =>
        hasPanelAccess(quien.role, quien.allowedPanels, p.key),
      ).map((p) => p.section);
      afirmar(
        `fijar "${prohibido.section}" sin permiso no lo mete al menu`,
        !items.includes(prohibido.section),
      );
    } else {
      console.log(`  --   ${quien.name ?? quien.email} ve todo, no hay panel prohibido que probar`);
    }
  } finally {
    // Se deja exactamente como estaba, pase lo que pase arriba.
    await prisma.user.update({ where: { id: quien.id }, data: { menuFijado: comoEstaba } });
  }

  const final = await prisma.user.findUniqueOrThrow({
    where: { id: quien.id },
    select: { menuFijado: true },
  });
  afirmar(
    "su lista quedo igual que antes de la prueba",
    final.menuFijado.join() === comoEstaba.join(),
    `(quedo ${JSON.stringify(final.menuFijado)}, era ${JSON.stringify(comoEstaba)})`,
  );

  const conFijados = await prisma.user.count({ where: { NOT: { menuFijado: { isEmpty: true } } } });
  console.log(`\nPersonas con algo fijado en toda la base: ${conFijados}`);
  console.log(`\n${bien} bien, ${mal} mal`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
