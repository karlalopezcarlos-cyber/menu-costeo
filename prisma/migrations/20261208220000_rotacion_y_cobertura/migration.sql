-- Rotacion y cobertura de inventario.
--
-- Tres numeros, en DIAS, en tres niveles: la organizacion pone el de arranque, la categoria lo
-- afina y el producto es la excepcion. Se resuelve producto ?? categoria ?? organizacion, asi
-- que la pantalla funciona el primer dia sin que nadie configure 643 productos.
--
-- Van en dias y no en cantidades porque una cantidad fija hay que volver a capturarla cada vez
-- que cambia la demanda; los dias se multiplican por el consumo diario y se ajustan solos.

ALTER TABLE "organizations"
  ADD COLUMN IF NOT EXISTS "diasObjetivo"   INTEGER NOT NULL DEFAULT 7,
  ADD COLUMN IF NOT EXISTS "diasReposicion" INTEGER NOT NULL DEFAULT 2,
  ADD COLUMN IF NOT EXISTS "diasSeguridad"  INTEGER NOT NULL DEFAULT 0;

-- Nulos a proposito: null NO es cero, es "hereda del nivel de arriba". Un cero aqui querria
-- decir "cero dias de cobertura", que es justo lo contrario de no haber configurado nada.
ALTER TABLE "product_categories"
  ADD COLUMN IF NOT EXISTS "diasObjetivo"   INTEGER,
  ADD COLUMN IF NOT EXISTS "diasReposicion" INTEGER,
  ADD COLUMN IF NOT EXISTS "diasSeguridad"  INTEGER;

ALTER TABLE "products"
  ADD COLUMN IF NOT EXISTS "diasObjetivo"   INTEGER,
  ADD COLUMN IF NOT EXISTS "diasReposicion" INTEGER,
  ADD COLUMN IF NOT EXISTS "diasSeguridad"  INTEGER;
