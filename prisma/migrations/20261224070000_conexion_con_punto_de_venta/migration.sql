-- La puerta por la que el punto de venta deja sus ventas en Fondo.
--
-- Soft Restaurant 11 trae un modulo que manda cada venta a una direccion configurable, con un
-- encabezado propio. Dos tablas: la llave de cada sucursal, y el buzon donde cae cada envio tal
-- como llego, antes de intentar entenderlo.

CREATE TYPE "PosEnvioEstado" AS ENUM ('RECIBIDO', 'PROCESADO', 'ERROR');

CREATE TABLE "pos_conexiones" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "sucursalId" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "idEmpresa" TEXT,
    "activa" BOOLEAN NOT NULL DEFAULT true,
    "ultimoEnvioEn" TIMESTAMP(3),
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pos_conexiones_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "pos_conexiones_sucursalId_key" ON "pos_conexiones"("sucursalId");
CREATE UNIQUE INDEX "pos_conexiones_token_key" ON "pos_conexiones"("token");
CREATE INDEX "pos_conexiones_organizationId_idx" ON "pos_conexiones"("organizationId");

CREATE TABLE "pos_envios" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "sucursalId" TEXT NOT NULL,
    "conexionId" TEXT NOT NULL,
    "cuerpo" JSONB NOT NULL,
    "ventas" INTEGER NOT NULL DEFAULT 0,
    "estado" "PosEnvioEstado" NOT NULL DEFAULT 'RECIBIDO',
    "detalle" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pos_envios_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "pos_envios_sucursalId_createdAt_idx" ON "pos_envios"("sucursalId", "createdAt");
CREATE INDEX "pos_envios_organizationId_estado_idx" ON "pos_envios"("organizationId", "estado");

ALTER TABLE "pos_conexiones" ADD CONSTRAINT "pos_conexiones_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "pos_conexiones" ADD CONSTRAINT "pos_conexiones_sucursalId_fkey" FOREIGN KEY ("sucursalId") REFERENCES "sucursales"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "pos_conexiones" ADD CONSTRAINT "pos_conexiones_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "pos_envios" ADD CONSTRAINT "pos_envios_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "pos_envios" ADD CONSTRAINT "pos_envios_sucursalId_fkey" FOREIGN KEY ("sucursalId") REFERENCES "sucursales"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "pos_envios" ADD CONSTRAINT "pos_envios_conexionId_fkey" FOREIGN KEY ("conexionId") REFERENCES "pos_conexiones"("id") ON DELETE CASCADE ON UPDATE CASCADE;
