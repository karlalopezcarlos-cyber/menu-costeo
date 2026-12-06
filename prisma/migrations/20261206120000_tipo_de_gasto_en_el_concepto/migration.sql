-- El tipo de gasto deja de preguntarse en cada captura y pasa a vivir en el concepto.
--
-- La renta siempre es "Renta" y el agua siempre es "Servicios": el tipo no cambia de un recibo
-- al siguiente. Preguntarlo cada vez era ofrecer quince opciones de las que catorce no aplican,
-- y bastaba un despiste para que la renta cayera en "Otros gastos" y el Estado de Resultados
-- dejara de cuadrar con la realidad.
ALTER TABLE "products" ADD COLUMN "expenseCategoryId" TEXT;

CREATE INDEX "products_expenseCategoryId_idx" ON "products"("expenseCategoryId");

-- SET NULL y no RESTRICT: borrar un tipo de gasto no debe impedirse por los conceptos que lo
-- usaban. El concepto se queda sin tipo y la pantalla vuelve a preguntarlo, que es recuperable.
ALTER TABLE "products" ADD CONSTRAINT "products_expenseCategoryId_fkey"
  FOREIGN KEY ("expenseCategoryId") REFERENCES "expense_categories"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

-- Se rellena con lo que ya se venia capturando, que es la mejor fuente que hay: si todos los
-- gastos de un concepto usaron siempre el mismo tipo, ese es su tipo. Donde hubo mezcla no se
-- adivina: el concepto se queda sin tipo y la pantalla lo sigue preguntando hasta que alguien
-- lo defina en el producto.
UPDATE "products" p
SET "expenseCategoryId" = usado."categoryId"
FROM (
  SELECT "productId", MIN("categoryId") AS "categoryId"
  FROM "expenses"
  WHERE "productId" IS NOT NULL AND "categoryId" IS NOT NULL
  GROUP BY "productId"
  HAVING COUNT(DISTINCT "categoryId") = 1
) usado
WHERE p."id" = usado."productId";
