-- Como estaba una receta ANTES de un cambio.
--
-- Fondo no guarda lo que descontó cada venta: lo vuelve a calcular con la receta de hoy cada vez
-- que alguien abre una pantalla. Mientras la receta no cambie eso esta bien. En cuanto alguien la
-- corrige, el consumo de inventario y el costo teorico de meses ya cerrados se mueven solos.
-- Aqui queda lo que la receta decia antes, con la fecha desde la cual manda la nueva.
--
-- Es aditiva: sin ninguna fila, todo se sigue calculando con la receta actual, igual que hoy.

CREATE TABLE IF NOT EXISTS "recipe_snapshots" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "recipeId" TEXT NOT NULL,
    -- EXCLUSIVA: esta foto vale para lo ANTERIOR a esta fecha.
    "vigenteHasta" DATE NOT NULL,
    "items" JSONB NOT NULL,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recipe_snapshots_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "recipe_snapshots_organizationId_recipeId_vigenteHasta_idx"
  ON "recipe_snapshots"("organizationId", "recipeId", "vigenteHasta");

ALTER TABLE "recipe_snapshots" DROP CONSTRAINT IF EXISTS "recipe_snapshots_organizationId_fkey";
ALTER TABLE "recipe_snapshots" ADD CONSTRAINT "recipe_snapshots_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "recipe_snapshots" DROP CONSTRAINT IF EXISTS "recipe_snapshots_recipeId_fkey";
ALTER TABLE "recipe_snapshots" ADD CONSTRAINT "recipe_snapshots_recipeId_fkey"
  FOREIGN KEY ("recipeId") REFERENCES "recipes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "recipe_snapshots" DROP CONSTRAINT IF EXISTS "recipe_snapshots_createdByUserId_fkey";
ALTER TABLE "recipe_snapshots" ADD CONSTRAINT "recipe_snapshots_createdByUserId_fkey"
  FOREIGN KEY ("createdByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
