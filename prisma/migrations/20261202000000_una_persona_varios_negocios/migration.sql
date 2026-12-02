-- Una persona, varios negocios.
--
-- Hasta hoy el acceso vivia en users.organizationId, un solo campo, y por eso la misma persona
-- necesitaba una cuenta por negocio. Esta tabla lo convierte en una lista.
--
-- Lo que el diff de Prisma propone y aqui NO va, igual que en las migraciones anteriores: soltar
-- y rehacer las dos llaves de portioning, tirar los tres indices de costGroupId/extrasRecipeId y
-- borrar la tabla playing_with_neon. Es deriva vieja de produccion y no le toca a este cambio.

-- CreateTable
CREATE TABLE "user_organizaciones" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_organizaciones_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "user_organizaciones_userId_idx" ON "user_organizaciones"("userId");

-- CreateIndex
CREATE INDEX "user_organizaciones_organizationId_idx" ON "user_organizaciones"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "user_organizaciones_userId_organizationId_key" ON "user_organizaciones"("userId", "organizationId");

-- AddForeignKey
ALTER TABLE "user_organizaciones" ADD CONSTRAINT "user_organizaciones_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_organizaciones" ADD CONSTRAINT "user_organizaciones_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Llenado inicial: cada quien queda conectado EXACTAMENTE al negocio donde ya estaba. Nadie gana
-- ni pierde acceso con esta migracion; lo unico que cambia es donde se guarda.
--
-- El id se arma a partir del id del usuario en vez de uno aleatorio para que correr esto dos
-- veces no pueda duplicar nada, y el ON CONFLICT cubre el resto.
INSERT INTO "user_organizaciones" ("id", "userId", "organizationId", "createdAt")
SELECT 'uorg_' || "id", "id", "organizationId", CURRENT_TIMESTAMP
FROM "users"
WHERE "organizationId" IS NOT NULL
ON CONFLICT ("userId", "organizationId") DO NOTHING;
