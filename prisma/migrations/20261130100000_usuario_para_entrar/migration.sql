-- Nombre corto para entrar, ademas del correo.
--
-- Opcional: quien no tenga uno sigue entrando con su correo, y la contrasena es la misma por
-- los dos caminos. Unico en toda la base, igual que el correo.
--
-- Como las anteriores, NO incluye la deriva que arrastra produccion (playing_with_neon, tres
-- indices creados a mano y dos llaves foraneas con otro onDelete): limpiarla es una decision
-- aparte.

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "username" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "users_username_key" ON "users"("username");
