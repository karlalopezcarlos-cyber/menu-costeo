-- Los modulos que cada persona fijo arriba de su menu, en el orden en que los fijo.
-- Se guardan las secciones ("purchases", "inventory"), no los href completos.
ALTER TABLE "users" ADD COLUMN "menuFijado" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
