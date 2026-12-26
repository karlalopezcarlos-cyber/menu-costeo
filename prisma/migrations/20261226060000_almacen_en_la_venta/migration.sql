-- El almacen de la venta, congelado.
--
-- La migracion anterior le puso almacen a la receta y la lectura preguntaba por el al vuelo:
-- "de que almacen es esta venta" se contestaba mirando lo que el platillo dice HOY. La prueba
-- lo tumbo con numeros, y esta migracion es el arreglo.
--
-- `Recipe.warehouseId` es un ajuste y no tiene historia. Mandar un platillo a Panaderia le
-- cargaba de golpe TODAS sus ventas viejas a un almacen recien creado, que al no tener conteo
-- arrastra desde el primer movimiento; mientras tanto el almacen que las venia descontando solo
-- soltaba las posteriores a su ultimo conteo. Las dos ventanas no son la misma y en medio se
-- perdia existencia: en LA MAR TERRANOVA, clasificar un platillo tiraba 2.3 litros de aceite de
-- oliva del inventario de la sucursal.
--
-- Congelar el almacen en la venta es el mismo patron que ya usan `ivaRate`, `iepsRate` y
-- `computedUnitCost` en Compras, y por la misma razon que dice su propio comentario: corregir
-- el dato de un catalogo no puede cambiar lo que decia un papel de hace tres meses. Asi,
-- cambiar el almacen de un platillo manda sobre lo que se venda de ahi en adelante y no toca
-- nada de lo ya vendido.
--
-- Nace nula, como todas: nulo = el almacen por omision de la sucursal. Las ventas ya capturadas
-- se siguen leyendo exactamente igual que hoy.

ALTER TABLE "daily_sales" ADD COLUMN IF NOT EXISTS "warehouseId" TEXT;

CREATE INDEX IF NOT EXISTS "daily_sales_warehouseId_idx" ON "daily_sales"("warehouseId");

DO $$ BEGIN
    ALTER TABLE "daily_sales" ADD CONSTRAINT "daily_sales_warehouseId_fkey"
        FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
