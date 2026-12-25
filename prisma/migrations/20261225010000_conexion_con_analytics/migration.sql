-- Conexion con Soft Restaurant Admin (Analytics): de donde Fondo baja las ventas.

CREATE TYPE "AnalyticsEstado" AS ENUM ('BAJADA', 'PROCESADA', 'ERROR');

CREATE TABLE "analytics_conexiones" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "correo" TEXT NOT NULL,
    "claveCifrada" TEXT NOT NULL,
    "activa" BOOLEAN NOT NULL DEFAULT true,
    "ultimaEntradaEn" TIMESTAMP(3),
    "ultimoError" TEXT,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "analytics_conexiones_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "analytics_conexiones_organizationId_key" ON "analytics_conexiones"("organizationId");

CREATE TABLE "analytics_empresas" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "conexionId" TEXT NOT NULL,
    "sucursalId" TEXT NOT NULL,
    "idEmpresa" TEXT NOT NULL,
    "nombreAlla" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "analytics_empresas_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "analytics_empresas_sucursalId_key" ON "analytics_empresas"("sucursalId");
CREATE UNIQUE INDEX "analytics_empresas_conexionId_idEmpresa_key" ON "analytics_empresas"("conexionId", "idEmpresa");
CREATE INDEX "analytics_empresas_organizationId_idx" ON "analytics_empresas"("organizationId");

CREATE TABLE "analytics_descargas" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "conexionId" TEXT NOT NULL,
    "sucursalId" TEXT NOT NULL,
    "fecha" DATE NOT NULL,
    "firme" BOOLEAN NOT NULL DEFAULT false,
    "filas" JSONB NOT NULL,
    "renglones" INTEGER NOT NULL DEFAULT 0,
    "total" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "estado" "AnalyticsEstado" NOT NULL DEFAULT 'BAJADA',
    "detalle" TEXT,
    "bajadaEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "analytics_descargas_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "analytics_descargas_sucursalId_fecha_key" ON "analytics_descargas"("sucursalId", "fecha");
CREATE INDEX "analytics_descargas_organizationId_fecha_idx" ON "analytics_descargas"("organizationId", "fecha");

ALTER TABLE "analytics_conexiones" ADD CONSTRAINT "analytics_conexiones_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "analytics_conexiones" ADD CONSTRAINT "analytics_conexiones_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "analytics_empresas" ADD CONSTRAINT "analytics_empresas_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "analytics_empresas" ADD CONSTRAINT "analytics_empresas_conexionId_fkey" FOREIGN KEY ("conexionId") REFERENCES "analytics_conexiones"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "analytics_empresas" ADD CONSTRAINT "analytics_empresas_sucursalId_fkey" FOREIGN KEY ("sucursalId") REFERENCES "sucursales"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "analytics_descargas" ADD CONSTRAINT "analytics_descargas_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "analytics_descargas" ADD CONSTRAINT "analytics_descargas_conexionId_fkey" FOREIGN KEY ("conexionId") REFERENCES "analytics_conexiones"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "analytics_descargas" ADD CONSTRAINT "analytics_descargas_sucursalId_fkey" FOREIGN KEY ("sucursalId") REFERENCES "sucursales"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
