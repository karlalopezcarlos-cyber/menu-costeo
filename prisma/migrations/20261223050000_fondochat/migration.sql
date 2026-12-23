-- FondoChat: conversaciones de una sucursal, uno a uno y el grupo de todo el equipo.
--
-- Los mensajes se borran solos a los 90 dias. El corte se aplica al LEER y el borrado de
-- verdad al mandar, asi que la regla se cumple aunque la limpieza no haya corrido.

CREATE TABLE "conversaciones" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "sucursalId" TEXT NOT NULL,
    -- true: el cuarto de toda la sucursal; quien pertenece se calcula, no se guarda.
    -- false: entre dos personas; quien pertenece son sus dos filas de participante.
    "esGrupo" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "conversaciones_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "conversaciones_sucursalId_idx" ON "conversaciones"("sucursalId");

CREATE TABLE "conversacion_participantes" (
    "id" TEXT NOT NULL,
    "conversacionId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    -- Nulo mientras no la haya abierto nunca: entonces todo le es nuevo.
    "lastReadAt" TIMESTAMP(3),

    CONSTRAINT "conversacion_participantes_pkey" PRIMARY KEY ("id")
);

-- Una sola fila por persona y conversacion. Es lo que impide que abrir dos pestanas deje a
-- alguien con dos marcas de lectura distintas.
CREATE UNIQUE INDEX "conversacion_participantes_conversacionId_userId_key"
    ON "conversacion_participantes"("conversacionId", "userId");
-- "en que conversaciones estoy", que es como se arma la lista y el numerito de no leidos.
CREATE INDEX "conversacion_participantes_userId_idx" ON "conversacion_participantes"("userId");

CREATE TABLE "mensajes" (
    "id" TEXT NOT NULL,
    "conversacionId" TEXT NOT NULL,
    -- Nulo si esa persona se dio de baja: el mensaje se queda y dice que lo escribio alguien
    -- que ya no esta, igual que en la bitacora de cuentas.
    "userId" TEXT,
    "texto" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- Lapida: quien lo escribio lo borro. El texto se vacia pero el renglon se queda.
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "mensajes_pkey" PRIMARY KEY ("id")
);

-- Asi se lee una conversacion y asi se cuenta lo no leido: los de ESTA, por fecha.
CREATE INDEX "mensajes_conversacionId_createdAt_idx" ON "mensajes"("conversacionId", "createdAt");

ALTER TABLE "conversaciones" ADD CONSTRAINT "conversaciones_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "conversaciones" ADD CONSTRAINT "conversaciones_sucursalId_fkey"
    FOREIGN KEY ("sucursalId") REFERENCES "sucursales"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "conversacion_participantes" ADD CONSTRAINT "conversacion_participantes_conversacionId_fkey"
    FOREIGN KEY ("conversacionId") REFERENCES "conversaciones"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "conversacion_participantes" ADD CONSTRAINT "conversacion_participantes_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "mensajes" ADD CONSTRAINT "mensajes_conversacionId_fkey"
    FOREIGN KEY ("conversacionId") REFERENCES "conversaciones"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- SET NULL y no CASCADE: dar de baja a alguien no puede borrar lo que se dijo en el chat.
ALTER TABLE "mensajes" ADD CONSTRAINT "mensajes_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
