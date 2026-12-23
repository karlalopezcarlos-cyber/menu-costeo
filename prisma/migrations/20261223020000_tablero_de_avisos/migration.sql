-- El tablero de avisos de cada sucursal: alguien con permiso escribe, su gente lee, y queda
-- constancia de quien lo vio y quien se dio por enterado.
--
-- La sucursal es columna propia de cada aviso, no se deduce de quien lo escribio: quien
-- escribe puede ver varias sucursales, pero el aviso vive en UNA y no se asoma en las demas.

-- Permiso nuevo. Leer el tablero no necesita ninguno --uno que no todos puedan abrir no sirve
-- de tablero-- asi que esto es solo para escribir en el.
ALTER TYPE "UserPermission" ADD VALUE IF NOT EXISTS 'PUBLISH_ANNOUNCEMENTS';

CREATE TABLE "announcements" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "sucursalId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "publishedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "archivedAt" TIMESTAMP(3),

    CONSTRAINT "announcements_pkey" PRIMARY KEY ("id")
);

-- Los tres campos juntos y en este orden porque asi es como se lee el tablero: los de ESTA
-- sucursal, los que no estan retirados, del mas nuevo al mas viejo.
CREATE INDEX "announcements_sucursalId_archivedAt_createdAt_idx"
    ON "announcements"("sucursalId", "archivedAt", "createdAt");

CREATE TABLE "announcement_reads" (
    "id" TEXT NOT NULL,
    "announcementId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "readAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- Nulo mientras no apriete "Enterado". Que el visto y el enterado sean dos columnas y no
    -- una es el punto: "le aparecio en la pantalla" y "ya lo sabe" no son lo mismo.
    "acknowledgedAt" TIMESTAMP(3),

    CONSTRAINT "announcement_reads_pkey" PRIMARY KEY ("id")
);

-- Una sola fila por persona y aviso: el visto se escribe cada vez que se abre el tablero, y
-- sin esto se acumularia una fila por visita.
CREATE UNIQUE INDEX "announcement_reads_announcementId_userId_key"
    ON "announcement_reads"("announcementId", "userId");

CREATE INDEX "announcement_reads_userId_idx" ON "announcement_reads"("userId");

ALTER TABLE "announcements" ADD CONSTRAINT "announcements_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "announcements" ADD CONSTRAINT "announcements_sucursalId_fkey"
    FOREIGN KEY ("sucursalId") REFERENCES "sucursales"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- SET NULL y no CASCADE: si quien lo escribio se da de baja, el aviso se queda en el tablero y
-- la tarjeta dice que lo escribio alguien que ya no esta. Borrar el aviso seria borrar lo que
-- la sucursal ya leyo.
ALTER TABLE "announcements" ADD CONSTRAINT "announcements_publishedByUserId_fkey"
    FOREIGN KEY ("publishedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "announcement_reads" ADD CONSTRAINT "announcement_reads_announcementId_fkey"
    FOREIGN KEY ("announcementId") REFERENCES "announcements"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "announcement_reads" ADD CONSTRAINT "announcement_reads_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
