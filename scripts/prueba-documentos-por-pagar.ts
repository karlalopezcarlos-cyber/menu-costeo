/**
 * La clave de un documento por pagar.
 *
 * Esta clave viaja al navegador y regresa en un formulario, y con ella se decide a que se le
 * abona dinero. Si se leyera mal, el abono se aplicaria al documento equivocado y el saldo del
 * proveedor quedaria mal sin que nada truene en pantalla.
 *
 * El caso que de verdad importa es el cuarto bloque: un numero pelon NO es una clave. Antes de
 * los gastos, el formulario mandaba el folio asi, y si eso se siguiera aceptando, el id de un
 * gasto o un folio ajeno podrian colarse por la misma puerta.
 */
import { claveDeFolio, claveDeGasto, leeClave, leeClaves } from "@/lib/payments/documentos";

let mal = 0;

function esperado(etiqueta: string, obtenido: unknown, quiero: unknown) {
  const a = JSON.stringify(obtenido);
  const b = JSON.stringify(quiero);
  const bien = a === b;
  console.error(bien ? "  ok " : "  MAL", etiqueta, "->", a, bien ? "" : `(queria ${b})`);
  if (!bien) mal++;
}

console.error("=== Ida y vuelta ===");
esperado("folio 12            ", claveDeFolio(12), "f:12");
esperado("gasto cmx1          ", claveDeGasto("cmx1"), "g:cmx1");
esperado("leer un folio       ", leeClave(claveDeFolio(12)), { tipo: "folio", folio: 12 });
esperado("leer un gasto       ", leeClave(claveDeGasto("cmx1")), { tipo: "gasto", expenseId: "cmx1" });

console.error("\n=== Un id de gasto nunca se lee como folio ===");
// Los dos prefijos existen justo para esto: el gasto "1" y el folio 1 no son lo mismo.
esperado("g:1 es gasto        ", leeClave("g:1"), { tipo: "gasto", expenseId: "1" });
esperado("f:1 es folio        ", leeClave("f:1"), { tipo: "folio", folio: 1 });

console.error("\n=== Basura ===");
esperado("vacio               ", leeClave(""), null);
esperado("sin prefijo         ", leeClave("12"), null);
esperado("folio no numerico   ", leeClave("f:abc"), null);
esperado("folio cero          ", leeClave("f:0"), null);
esperado("folio negativo      ", leeClave("f:-3"), null);
esperado("folio con decimales ", leeClave("f:1.5"), null);
esperado("gasto sin id        ", leeClave("g:"), null);
esperado("otro prefijo        ", leeClave("x:1"), null);
esperado("inyeccion           ", leeClave("'; delete from supplier_payments;--"), null);
esperado("espacios alrededor  ", leeClave("  f:7  "), { tipo: "folio", folio: 7 });

console.error("\n=== La lista que mandan los botones de liquidar en bloque ===");
esperado("tres validas        ", leeClaves("f:1,g:abc,f:2").length, 3);
// La basura se tira callada: liquidar 3 de 4 es mejor que tronar y no liquidar nada.
esperado("la basura se cae    ", leeClaves("f:1,nada,g:abc").length, 2);
esperado("lista vacia         ", leeClaves(""), []);
esperado("puras comas         ", leeClaves(",,,"), []);

console.error(mal === 0 ? "\nTodo bien." : `\n${mal} mal.`);
process.exit(mal === 0 ? 0 : 1);
