-- La libreta de pendientes de cada persona.
--
-- Privada de verdad: solo la ven sus participantes, sin puerta de atras para dueno ni
-- superadmin. Por eso no hay columna de "visible para la sucursal": la sucursal solo sirve
-- para saber con quien se puede compartir.

CREATE TABLE "pendientes" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "sucursalId" TEXT NOT NULL,
    "texto" TEXT NOT NULL,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    -- La captura, guardada igual que la foto de una nota de compra (purchase_documents). Se
    -- sirve por su propia ruta y nunca se trae en las consultas de la lista.
    "imagen" BYTEA,
    "imagenMime" TEXT,
    "imagenNombre" TEXT,

    CONSTRAINT "pendientes_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "pendientes_sucursalId_idx" ON "pendientes"("sucursalId");

CREATE TABLE "pendiente_participantes" (
    "id" TEXT NOT NULL,
    "pendienteId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    -- La palomita vive aqui y no en el pendiente: al compartirlo, cada quien marca la suya.
    "doneAt" TIMESTAMP(3),
    -- Quien se lo paso, cuando no lo escribio uno mismo.
    "fromUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pendiente_participantes_pkey" PRIMARY KEY ("id")
);

-- Una sola fila por persona y pendiente: compartir dos veces con la misma persona no le pone
-- la tarea dos veces en su lista.
CREATE UNIQUE INDEX "pendiente_participantes_pendienteId_userId_key"
    ON "pendiente_participantes"("pendienteId", "userId");

-- Por aqui entra la consulta de siempre: "mis pendientes, primero los que me faltan".
CREATE INDEX "pendiente_participantes_userId_doneAt_idx"
    ON "pendiente_participantes"("userId", "doneAt");

ALTER TABLE "pendientes" ADD CONSTRAINT "pendientes_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "pendientes" ADD CONSTRAINT "pendientes_sucursalId_fkey"
    FOREIGN KEY ("sucursalId") REFERENCES "sucursales"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "pendientes" ADD CONSTRAINT "pendientes_createdByUserId_fkey"
    FOREIGN KEY ("createdByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- CASCADE en el pendiente: si el pendiente se va, se van sus participaciones. Y CASCADE en el
-- usuario: dar de baja a alguien le quita sus pendientes de encima, que para eso eran suyos.
ALTER TABLE "pendiente_participantes" ADD CONSTRAINT "pendiente_participantes_pendienteId_fkey"
    FOREIGN KEY ("pendienteId") REFERENCES "pendientes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "pendiente_participantes" ADD CONSTRAINT "pendiente_participantes_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "pendiente_participantes" ADD CONSTRAINT "pendiente_participantes_fromUserId_fkey"
    FOREIGN KEY ("fromUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
