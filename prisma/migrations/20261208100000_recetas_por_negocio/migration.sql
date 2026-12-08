-- Una receta es del negocio, no de la sucursal.
--
-- Hasta hoy, crear una receta en la central la clonaba VACIA a cada sucursal. El resultado,
-- medido en produccion el 7 de diciembre de 2026: 764 copias en sucursales no centrales, con
-- cero ingredientes, cero ventas, cero alias, cero conteos y cero tickets entre todas. La
-- sucursal de enfrente veia 542 recetas "Sin ingredientes" y ningun costo.
--
-- Esta migracion las fusiona. El orden importa: primero se repunta lo que apunte a una copia,
-- luego se borran las copias, y hasta el final se pone el unique por negocio, que es el que
-- impide que vuelvan a aparecer. Todo corre en una transaccion: si algo apunta a una copia y
-- no esta contemplado aqui, la llave foranea truena y NO se aplica nada.

-- Las copias: recetas que viven en una sucursal que no es la central de su negocio y que
-- tienen una tocaya en esa central. Esa tocaya es la que sobrevive.
CREATE TEMP TABLE fusion AS
SELECT copia.id AS copia_id, central.id AS central_id
FROM "recipes" copia
JOIN "sucursales" s ON s.id = copia."sucursalId" AND s."isCentral" = false
JOIN "sucursales" c ON c."organizationId" = copia."organizationId" AND c."isCentral" = true
JOIN "recipes" central ON central."sucursalId" = c.id AND central.name = copia.name;

-- Lo unico que en la medicion colgaba de una copia: 3 renglones de requisicion que la tenian
-- como subreceta destino. Se repuntan a la receta que sobrevive. Los demas FK se listan por si
-- algo entro entre la medicion y el dia que esto corre; si no hay nada, no cambian un renglon.
UPDATE "requisicion_items" ri SET "destSubRecipeId" = f.central_id FROM fusion f WHERE ri."destSubRecipeId" = f.copia_id;
UPDATE "requisicion_items" ri SET "subRecipeId"     = f.central_id FROM fusion f WHERE ri."subRecipeId" = f.copia_id;
UPDATE "recipe_items" x SET "subRecipeId"   = f.central_id FROM fusion f WHERE x."subRecipeId" = f.copia_id;
UPDATE "daily_sales" x SET "recipeId"       = f.central_id FROM fusion f WHERE x."recipeId" = f.copia_id;
UPDATE "dish_aliases" x SET "recipeId"      = f.central_id FROM fusion f WHERE x."recipeId" = f.copia_id;
UPDATE "inventory_count_items" x SET "subRecipeId" = f.central_id FROM fusion f WHERE x."subRecipeId" = f.copia_id;
UPDATE "production_entries" x SET "subRecipeId" = f.central_id FROM fusion f WHERE x."subRecipeId" = f.copia_id;
UPDATE "waste_entries" x SET "subRecipeId"  = f.central_id FROM fusion f WHERE x."subRecipeId" = f.copia_id;
UPDATE "sale_ticket_items" x SET "recipeId" = f.central_id FROM fusion f WHERE x."recipeId" = f.copia_id;
UPDATE "store_order_items" x SET "recipeId" = f.central_id FROM fusion f WHERE x."recipeId" = f.copia_id;
UPDATE "planning_run_items" x SET "subRecipeId" = f.central_id FROM fusion f WHERE x."subRecipeId" = f.copia_id;
UPDATE "portioning_outputs" x SET "recipeId" = f.central_id FROM fusion f WHERE x."recipeId" = f.copia_id;
UPDATE "costeador_items" x SET "subRecipeId" = f.central_id FROM fusion f WHERE x."subRecipeId" = f.copia_id;
UPDATE "costeador" x SET "recipeId" = f.central_id FROM fusion f WHERE x."recipeId" = f.copia_id;
UPDATE "products" x SET "extrasRecipeId" = f.central_id FROM fusion f WHERE x."extrasRecipeId" = f.copia_id;
UPDATE "recipes" x SET "sourceRecipeId" = f.central_id FROM fusion f WHERE x."sourceRecipeId" = f.copia_id;

-- La bitacora y los precios de traspaso se van con la copia: son de esa copia, no de la receta.
DELETE FROM "recipe_activities" WHERE "recipeId" IN (SELECT copia_id FROM fusion);
DELETE FROM "internal_transfer_prices" WHERE "recipeId" IN (SELECT copia_id FROM fusion);
DELETE FROM "inventory_count_item_changes" WHERE "subRecipeId" IN (SELECT copia_id FROM fusion);
DELETE FROM "daily_sale_changes" WHERE "recipeId" IN (SELECT copia_id FROM fusion);
DELETE FROM "audit_comments" WHERE "subRecipeId" IN (SELECT copia_id FROM fusion);
DELETE FROM "recipe_items" WHERE "recipeId" IN (SELECT copia_id FROM fusion);

DELETE FROM "recipes" WHERE id IN (SELECT copia_id FROM fusion);

-- Las que NO tienen tocaya en la central no se borran: se mudan a la central, que es donde
-- ahora vive el catalogo. Son pocas (1 en la medicion) pero son recetas que alguien creo.
UPDATE "recipes" r
SET "sucursalId" = c.id
FROM "sucursales" s, "sucursales" c
WHERE r."sucursalId" = s.id
  AND s."isCentral" = false
  AND c."organizationId" = r."organizationId"
  AND c."isCentral" = true
  AND NOT EXISTS (
    SELECT 1 FROM "recipes" otra
    WHERE otra."organizationId" = r."organizationId" AND otra.name = r.name AND otra.id <> r.id
  );

-- Lo que quede duplicado despues de mudar (dos sucursales no centrales con el mismo nombre y
-- ninguna en la central) hace fallar el unique de abajo, y asi tiene que ser: eso ya no es
-- ruido del clonado, es trabajo de alguien y no se borra sin mirarlo.
DROP INDEX "recipes_sucursalId_name_key";
CREATE UNIQUE INDEX "recipes_organizationId_name_key" ON "recipes"("organizationId", "name");

DROP TABLE fusion;
