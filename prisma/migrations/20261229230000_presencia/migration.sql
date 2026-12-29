-- Presencia en FondoChat: la ultima vez que cada quien dio senial de vida.
--
-- No toca un solo dato existente: una columna nueva que nace nula. Nula no significa "no entra",
-- significa "no se le ha visto desde que esto existe", y asi lo dice la pantalla.

ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "lastSeenAt" TIMESTAMP(3);
