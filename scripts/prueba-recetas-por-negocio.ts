/**
 * Ninguna consulta de recetas vuelve a filtrar por sucursal.
 *
 * Una receta es del negocio. El dia que alguien escriba `prisma.recipe.findMany({ where: {
 * sucursalId } })` -copiando el patron de una consulta de compras, que SI es por sucursal- la
 * sucursal de enfrente vuelve a quedarse sin recetas, y eso no se nota en ninguna prueba: la
 * pantalla carga bien, nada mas sale vacia. Por eso esto se revisa leyendo el codigo.
 *
 * El costo si es de cada sucursal, y eso no se toca: los ingredientes se valuan con las
 * compras de donde se este parado (getSucursalProductCosts). Lo que no puede volver a pasar es
 * que la RECETA dependa de la sucursal.
 *
 *   npx tsx scripts/prueba-recetas-por-negocio.ts
 */
import fs from "node:fs";
import path from "node:path";

const RAIZ = process.cwd();
const CARPETAS = ["app", "lib"];
const OPS =
  "findMany|findFirst|findUnique|findFirstOrThrow|findUniqueOrThrow|count|aggregate|groupBy|updateMany|deleteMany|update|delete|upsert";

let mal = 0;

function archivos(dir: string): string[] {
  const salida: string[] = [];
  for (const entrada of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entrada.name);
    if (entrada.isDirectory()) {
      if (["node_modules", ".next", "generated", ".git"].includes(entrada.name)) continue;
      salida.push(...archivos(p));
    } else if (p.endsWith(".ts") || p.endsWith(".tsx")) {
      salida.push(p);
    }
  }
  return salida;
}

/** Donde cierra el parentesis o la llave que abre en `i`, saltandose textos y comentarios. */
function cierre(s: string, i: number, abre: string, cierra: string): number {
  let profundidad = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === '"' || c === "'" || c === "`") {
      const comilla = c;
      i++;
      while (i < s.length) {
        if (s[i] === "\\") { i += 2; continue; }
        if (s[i] === comilla) break;
        i++;
      }
    } else if (c === "/" && s[i + 1] === "/") {
      while (i < s.length && s[i] !== "\n") i++;
    } else if (c === "/" && s[i + 1] === "*") {
      i = s.indexOf("*/", i) + 1;
    } else if (c === abre) {
      profundidad++;
    } else if (c === cierra) {
      profundidad--;
      if (profundidad === 0) return i;
    }
    i++;
  }
  return -1;
}

const llamada = new RegExp(`\\.recipe\\.(${OPS})\\s*\\(`, "g");
let revisadas = 0;

for (const carpeta of CARPETAS) {
  for (const archivo of archivos(path.join(RAIZ, carpeta))) {
    const texto = fs.readFileSync(archivo, "utf8");
    llamada.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = llamada.exec(texto)) !== null) {
      const abre = texto.indexOf("(", m.index + m[0].length - 1);
      const cierra_ = cierre(texto, abre, "(", ")");
      const cuerpo = texto.slice(abre, cierra_ + 1);
      const where = /\bwhere\s*:\s*\{/.exec(cuerpo);
      if (!where) continue;
      revisadas++;
      const llave = cuerpo.indexOf("{", where.index + where[0].length - 1);
      const fin = cierre(cuerpo, llave, "{", "}");
      const dentro = cuerpo.slice(llave + 1, fin);

      // Solo el primer nivel del where: un `dailySales: { some: { sucursalId } }` anidado si
      // es legitimo, porque las ventas si son de una sucursal.
      let profundidad = 0;
      for (let i = 0; i < dentro.length; i++) {
        const c = dentro[i];
        if (c === "{" || c === "[" || c === "(") profundidad++;
        else if (c === "}" || c === "]" || c === ")") profundidad--;
        else if (profundidad === 0 && dentro.startsWith("sucursalId", i)) {
          const linea = texto.slice(0, m.index).split("\n").length;
          console.error(
            `  MAL ${path.relative(RAIZ, archivo)}:${linea} filtra recetas por sucursalId`,
          );
          mal++;
          break;
        }
      }
    }
  }
}

console.error(`Revisadas ${revisadas} consultas de recetas con filtro.`);

// Y el clonado no vuelve: era el otro lado de la misma moneda.
for (const prohibido of ["cloneRecipeToOtherSucursales", "copyIngredientsFromSource", "resolveDestRecipeIds"]) {
  const encontrado = CARPETAS.flatMap((c) => archivos(path.join(RAIZ, c))).some((a) =>
    fs.readFileSync(a, "utf8").includes(prohibido),
  );
  if (encontrado) {
    console.error(`  MAL volvio "${prohibido}": el clonado por sucursal ya no existe.`);
    mal++;
  } else {
    console.error(`  ok  sin "${prohibido}"`);
  }
}

if (mal > 0) {
  console.error(`\n${mal} fallas`);
  process.exit(1);
}
console.error("\ntodo bien");
