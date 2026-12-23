-- Comentarios en un pendiente: lo que se dicen quienes lo comparten.
--
-- Los ven los mismos que ven el pendiente y nadie mas. No hay columna de visibilidad: quien
-- puede leer el pendiente puede leer sus comentarios, y quien no, no.

CREATE TABLE "pendiente_comentarios" (
    "id" TEXT NOT NULL,
    "pendienteId" TEXT NOT NULL,
    -- Nulo si esa persona se da de baja: el comentario se queda y dice que lo escribio alguien
    -- que ya no esta. Borrar lo que se dijo seria borrar el hilo de los demas.
    "userId" TEXT,
    "texto" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pendiente_comentarios_pkey" PRIMARY KEY ("id")
);

-- Asi se lee el hilo: los de ESTE pendiente, del mas viejo al mas nuevo.
CREATE INDEX "pendiente_comentarios_pendienteId_createdAt_idx"
    ON "pendiente_comentarios"("pendienteId", "createdAt");

-- CASCADE: si el pendiente desaparece porque ya no lo tiene nadie, su hilo se va con el.
ALTER TABLE "pendiente_comentarios" ADD CONSTRAINT "pendiente_comentarios_pendienteId_fkey"
    FOREIGN KEY ("pendienteId") REFERENCES "pendientes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "pendiente_comentarios" ADD CONSTRAINT "pendiente_comentarios_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
