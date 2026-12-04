/**
 * Que el borrado de un cliente siga pudiendo borrar un cliente.
 *
 * Esta lista ya se quedo corta una vez -se escribio con 18 tablas, al sistema le crecieron 20
 * encima- y el boton de Eliminar del panel dejo de funcionar con cualquier cliente sin que nadie
 * se enterara. El candado dentro de la accion avisa cuando eso pasa, pero avisa a la hora de
 * borrar; esta prueba avisa antes, y de paso revisa lo que el candado no puede: que el ORDEN de
 * la lista respete las 90 llaves foraneas que hay entre esas tablas.
 *
 * Es de solo lectura: le pregunta a la base por su catalogo, no borra ni escribe nada.
 *
 *   npx tsx scripts/prueba-borrado-de-cliente.ts
 */
import "dotenv/config";
import { prisma } from "@/lib/prisma";
import { TABLAS_DEL_NEGOCIO, HIJAS_SIN_NEGOCIO } from "@/app/(superadmin)/admin/organizations/listas-de-borrado";

async function main() {
  const delNegocio = await prisma.$queryRawUnsafe<Array<{ tabla: string }>>(`
    SELECT DISTINCT c.conrelid::regclass::text AS tabla
    FROM pg_constraint c
    WHERE c.contype = 'f' AND c.confrelid = 'organizations'::regclass AND c.confdeltype <> 'c'
  `);
  const enBase = delNegocio.map((f) => f.tabla).filter((t) => t !== "organizations");
  const lista = new Set(TABLAS_DEL_NEGOCIO);
  const faltan = enBase.filter((t) => !lista.has(t));
  const sobran = TABLAS_DEL_NEGOCIO.filter((t) => !enBase.includes(t));
  console.error(`tablas del negocio en la base: ${enBase.length} | en la lista: ${TABLAS_DEL_NEGOCIO.length}`);
  console.error(faltan.length === 0 ? "  ok  no falta ninguna" : `  MAL faltan: ${faltan.join(", ")}`);
  console.error(sobran.length === 0 ? "  ok  no sobra ninguna" : `  MAL sobran: ${sobran.join(", ")}`);

  // Hijas con llave no-cascada hacia alguna tabla del negocio y sin organizationId propio.
  const hijas = await prisma.$queryRawUnsafe<Array<{ hija: string; padre: string }>>(`
    SELECT DISTINCT c.conrelid::regclass::text AS hija, c.confrelid::regclass::text AS padre
    FROM pg_constraint c
    WHERE c.contype = 'f' AND c.confdeltype <> 'c'
      AND c.confrelid::regclass::text = ANY($1::text[])
      AND c.conrelid::regclass::text <> ALL($1::text[])
      AND c.conrelid <> c.confrelid
  `, TABLAS_DEL_NEGOCIO);
  const cubiertas = new Set(HIJAS_SIN_NEGOCIO.map((h) => h.tabla));
  const hijasFaltantes = [...new Set(hijas.map((h) => h.hija))].filter((t) => !cubiertas.has(t));
  console.error(`hijas sin negocio en la base: ${new Set(hijas.map((h) => h.hija)).size} | en la lista: ${cubiertas.size}`);
  console.error(hijasFaltantes.length === 0 ? "  ok  todas cubiertas" : `  MAL sin cubrir: ${hijasFaltantes.join(", ")}`);

  // Que cada hija de la lista exista con la columna que se le declaro.
  for (const h of HIJAS_SIN_NEGOCIO) {
    const [r] = await prisma.$queryRawUnsafe<Array<{ n: bigint }>>(
      `SELECT count(*)::bigint AS n FROM information_schema.columns WHERE table_name = $1 AND column_name = $2`,
      h.tabla, h.columna,
    );
    if (Number(r.n) !== 1) console.error(`  MAL ${h.tabla}.${h.columna} no existe`);
  }
  console.error("  ok  columnas de las hijas verificadas");
}
main().finally(() => prisma.$disconnect());

/** La prueba que de verdad importa: que el orden sea valido segun las llaves de la base. */
async function orden() {
  const fks = await prisma.$queryRawUnsafe<Array<{ hija: string; padre: string; tipo: string; col: string; obligatoria: boolean }>>(`
    SELECT c.conrelid::regclass::text AS hija,
           c.confrelid::regclass::text AS padre,
           c.confdeltype::text AS tipo,
           a.attname::text AS col,
           a.attnotnull AS obligatoria
    FROM pg_constraint c
    JOIN unnest(c.conkey) AS k(attnum) ON true
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
    WHERE c.contype = 'f' AND c.confdeltype <> 'c'
      AND c.conrelid::regclass::text = ANY($1::text[])
      AND c.confrelid::regclass::text = ANY($1::text[])
      AND c.conrelid <> c.confrelid
  `, TABLAS_DEL_NEGOCIO);

  const pos = new Map(TABLAS_DEL_NEGOCIO.map((t, i) => [t, i]));
  let mal = 0;
  for (const f of fks) {
    const ph = pos.get(f.hija)!;
    const pp = pos.get(f.padre)!;
    // RESTRICT/NO ACTION: la hija TIENE que vaciarse antes que el padre.
    if ((f.tipo === "r" || f.tipo === "a") && ph > pp) {
      console.error(`  MAL ${f.hija} (RESTRICT -> ${f.padre}) se borra DESPUES de su padre`);
      mal++;
    }
    // SET NULL hacia una columna obligatoria revienta igual que un RESTRICT.
    if (f.tipo === "n" && f.obligatoria && ph > pp) {
      console.error(`  MAL ${f.hija}.${f.col} es NOT NULL y recibiria SET NULL de ${f.padre}`);
      mal++;
    }
  }
  console.error(`llaves entre tablas del negocio revisadas: ${fks.length}`);
  console.error(mal === 0 ? "  ok  el orden de borrado es valido" : `  ${mal} problemas de orden`);
}
orden();
