-- La venta diaria era unica por (negocio, platillo, fecha). Las sucursales de un mismo negocio
-- comparten el catalogo de platillos, asi que esa llave no dejaba caber dos ventas del mismo
-- platillo el mismo dia: la segunda importacion ACTUALIZABA el renglon de la otra sucursal
-- (sus cantidades, con el nombre de la sucursal equivocada), y despues borrar ese dia en una
-- sucursal se llevaba las ventas de la otra.
--
-- La llave nueva es mas ancha que la vieja, asi que ningun dato existente la viola: cualquier
-- fila que cumplia (negocio, platillo, fecha) cumple (negocio, sucursal, platillo, fecha).
-- Lo que se perdio antes de esta migracion no vuelve solo; se rearma desde import_rows.

CREATE UNIQUE INDEX IF NOT EXISTS "daily_sales_organizationId_sucursalId_recipeId_date_key"
  ON "daily_sales" ("organizationId", "sucursalId", "recipeId", "date");

-- Se conserva como indice NO unico: las consultas que buscan un platillo en un dia sin saber la
-- sucursal seguian apoyandose en el.
CREATE INDEX IF NOT EXISTS "daily_sales_organizationId_recipeId_date_idx"
  ON "daily_sales" ("organizationId", "recipeId", "date");

DROP INDEX IF EXISTS "daily_sales_organizationId_recipeId_date_key";
