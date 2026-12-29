-- Una transformacion puede partir de una MEZCLA (subreceta), no solo de un producto.
--
-- Karla: "entra 1 kg de mezcla, salen porciones, y a la vez descuenta el kilo de mezcla y los
-- ingredientes que la conforman; no sera necesario registrar primero la produccion".
--
-- En Fondo una subreceta ya es un renglon de inventario: se produce, se consume y se cuenta.
-- Por eso las dos cosas de esa frase caben sin contarse doble: la transformacion consume el
-- kilo de mezcla, y si no habia mezcla hecha, antes produce la que falte --y esa produccion es
-- la que descuenta molida y tocino--. Lo que ya estaba hecho se usa primero.
--
-- Nada se mueve aqui: solo columnas nuevas, todas nulas, y dos que dejan de ser obligatorias.
-- Lo ya capturado sigue exactamente igual --todas las transformaciones de hoy traen producto--
-- y la regla de "uno de los dos" la pone la captura, no la base: ponerla aqui como CHECK
-- obligaria a una migracion cada vez que aparezca una tercera clase de origen.

ALTER TABLE "portioning_entries" ALTER COLUMN "productId" DROP NOT NULL;
ALTER TABLE "portioning_entries" ADD COLUMN IF NOT EXISTS "subRecipeId" TEXT;

ALTER TABLE "transformation_templates" ALTER COLUMN "sourceProductId" DROP NOT NULL;
ALTER TABLE "transformation_templates" ADD COLUMN IF NOT EXISTS "sourceSubRecipeId" TEXT;

-- La produccion que una transformacion haga sola cuelga de ella y se borra con ella: si se
-- deshace la transformacion y la produccion se quedara, los ingredientes seguirian descontados
-- por algo que ya no existe.
ALTER TABLE "production_entries" ADD COLUMN IF NOT EXISTS "portioningEntryId" TEXT;

DO $$ BEGIN
  ALTER TABLE "portioning_entries"
    ADD CONSTRAINT "portioning_entries_subRecipeId_fkey"
    FOREIGN KEY ("subRecipeId") REFERENCES "recipes"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "transformation_templates"
    ADD CONSTRAINT "transformation_templates_sourceSubRecipeId_fkey"
    FOREIGN KEY ("sourceSubRecipeId") REFERENCES "recipes"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "production_entries"
    ADD CONSTRAINT "production_entries_portioningEntryId_fkey"
    FOREIGN KEY ("portioningEntryId") REFERENCES "portioning_entries"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE INDEX IF NOT EXISTS "portioning_entries_organizationId_subRecipeId_idx"
  ON "portioning_entries"("organizationId", "subRecipeId");
CREATE INDEX IF NOT EXISTS "transformation_templates_sourceSubRecipeId_idx"
  ON "transformation_templates"("sourceSubRecipeId");
CREATE INDEX IF NOT EXISTS "production_entries_portioningEntryId_idx"
  ON "production_entries"("portioningEntryId");
