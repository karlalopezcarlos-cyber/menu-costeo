-- Que la bitacora de una cuenta no se borre con la cuenta.
--
-- Antes, borrar una cuenta obligaba a borrar su historial: la llave foranea era obligatoria y
-- no habia donde dejarlo. Eso hacia del borrado una manera de desaparecer el rastro, que es lo
-- contrario de lo que promete la pantalla ("cada movimiento queda con nombre y hora en la
-- bitacora"), y obligaba a un candado raro -no dejar borrar cuentas a las que ya les habian
-- borrado movimientos- que en la practica dejaba cuentas vacias imposibles de quitar.
--
-- Con la columna opcional y SET NULL, el renglon sobrevive. El mensaje ya trae el nombre de la
-- cuenta escrito, asi que se sigue leyendo igual de bien sin la cuenta detras.
ALTER TABLE "account_activities" ALTER COLUMN "accountId" DROP NOT NULL;

ALTER TABLE "account_activities" DROP CONSTRAINT IF EXISTS "account_activities_accountId_fkey";
ALTER TABLE "account_activities" ADD CONSTRAINT "account_activities_accountId_fkey"
    FOREIGN KEY ("accountId") REFERENCES "accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Para poder anotar el borrado mismo, que se queda sin cuenta a la cual colgarse.
ALTER TYPE "AccountActivityType" ADD VALUE IF NOT EXISTS 'CUENTA_BORRADA';
