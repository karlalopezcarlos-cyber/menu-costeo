-- El almacen en todo lo que mueve inventario.
--
-- Hasta aqui los almacenes existian como catalogo y nada mas: ningun movimiento decia de que
-- almacen salio ni a cual entro, asi que la existencia por almacen era cero por construccion.
-- Esto agrega esa columna donde hace falta y en ningun otro lado.
--
-- NO MUEVE UN SOLO DATO. Todas las columnas nacen nulas, y nulo quiere decir "el almacen por
-- omision de la sucursal". Esa es toda la razon por la que esta migracion no reescribe
-- historia: una sucursal que ya venia operando crea su almacen (ej. OPERACION), lo deja por
-- omision, y sus meses de compras, mermas y conteos se leen como de ahi sin tocarse. Los
-- almacenes nuevos nacen vacios y arrancan con sus propios movimientos.
--
-- Las columnas van en el RENGLON y no en el documento donde el documento puede repartirse:
-- una nota del proveedor trae la harina de la panaderia y el refresco de la barra. El conteo
-- es la excepcion, porque contar es un acto fisico de un lugar.

-- A que almacen entro cada renglon de compra.
ALTER TABLE "purchases" ADD COLUMN IF NOT EXISTS "warehouseId" TEXT;

-- De que almacen se perdio.
ALTER TABLE "waste_entries" ADD COLUMN IF NOT EXISTS "warehouseId" TEXT;

-- Donde se produjo: la subreceta entra ahi y sus insumos salen de ahi.
ALTER TABLE "production_entries" ADD COLUMN IF NOT EXISTS "warehouseId" TEXT;

-- Donde se transformo: el granel sale de ahi y las porciones entran ahi.
ALTER TABLE "portioning_entries" ADD COLUMN IF NOT EXISTS "warehouseId" TEXT;

-- De que almacen es el conteo. Es la pieza que de verdad separa las existencias: todo el
-- inventario teorico arranca del ultimo conteo, asi que un conteo por almacen le da a cada
-- almacen su propio punto de partida.
ALTER TABLE "inventory_counts" ADD COLUMN IF NOT EXISTS "warehouseId" TEXT;

-- De que almacen sale y a cual entra cada renglon de una requisicion. Son dos columnas por la
-- misma razon que subRecipeId/destSubRecipeId: los dos lados son renglones de inventario
-- distintos, y lo que en una sucursal salio de la barra en la otra puede entrar a la bodega.
ALTER TABLE "requisicion_items" ADD COLUMN IF NOT EXISTS "warehouseId" TEXT;
ALTER TABLE "requisicion_items" ADD COLUMN IF NOT EXISTS "destWarehouseId" TEXT;

-- El almacen del PLATILLO COMPLETO: si la michelada esta en Barra, su cerveza y su limon salen
-- de Barra aunque el limon viva en la cocina. Vive en la receta porque una receta es del
-- negocio entero, igual que el catalogo de almacenes.
ALTER TABLE "recipes" ADD COLUMN IF NOT EXISTS "warehouseId" TEXT;

CREATE INDEX IF NOT EXISTS "purchases_warehouseId_idx" ON "purchases"("warehouseId");
CREATE INDEX IF NOT EXISTS "waste_entries_warehouseId_idx" ON "waste_entries"("warehouseId");
CREATE INDEX IF NOT EXISTS "production_entries_warehouseId_idx" ON "production_entries"("warehouseId");
CREATE INDEX IF NOT EXISTS "portioning_entries_warehouseId_idx" ON "portioning_entries"("warehouseId");
CREATE INDEX IF NOT EXISTS "inventory_counts_sucursalId_warehouseId_date_idx"
    ON "inventory_counts"("sucursalId", "warehouseId", "date");
CREATE INDEX IF NOT EXISTS "requisicion_items_warehouseId_idx" ON "requisicion_items"("warehouseId");
CREATE INDEX IF NOT EXISTS "requisicion_items_destWarehouseId_idx" ON "requisicion_items"("destWarehouseId");
CREATE INDEX IF NOT EXISTS "recipes_warehouseId_idx" ON "recipes"("warehouseId");

-- ON DELETE SET NULL en todas: un almacen no se borra nunca (se desactiva), pero si algun dia
-- se borrara, perder el renglon de la compra seria mucho peor que perder su almacen.
DO $$ BEGIN
    ALTER TABLE "purchases" ADD CONSTRAINT "purchases_warehouseId_fkey"
        FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE "waste_entries" ADD CONSTRAINT "waste_entries_warehouseId_fkey"
        FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE "production_entries" ADD CONSTRAINT "production_entries_warehouseId_fkey"
        FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE "portioning_entries" ADD CONSTRAINT "portioning_entries_warehouseId_fkey"
        FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE "inventory_counts" ADD CONSTRAINT "inventory_counts_warehouseId_fkey"
        FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE "requisicion_items" ADD CONSTRAINT "requisicion_items_warehouseId_fkey"
        FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE "requisicion_items" ADD CONSTRAINT "requisicion_items_destWarehouseId_fkey"
        FOREIGN KEY ("destWarehouseId") REFERENCES "warehouses"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE "recipes" ADD CONSTRAINT "recipes_warehouseId_fkey"
        FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
