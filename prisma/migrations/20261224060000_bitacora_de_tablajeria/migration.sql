-- Bitacora de las transformaciones (tablajeria).
--
-- El costo de una porcion no sale de ninguna factura: sale de la transformacion. Si alguien
-- corrige cuanto entro tres semanas despues, cambia el costo de cada platillo que usa esa
-- porcion. Hasta hoy esa correccion no era posible y, cuando lo sea, no puede ser anonima.
--
-- Va por folio y sin llave foranea a la transformacion a proposito: cuando se borra, ese es
-- justo el movimiento que hay que poder ver despues.

CREATE TYPE "PortioningActivityType" AS ENUM ('REGISTRADA', 'EDITADA', 'BORRADA', 'RENDIMIENTO_APLICADO');

CREATE TABLE "portioning_activities" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "sucursalId" TEXT NOT NULL,
    "folio" INTEGER NOT NULL,
    "type" "PortioningActivityType" NOT NULL,
    "message" TEXT NOT NULL,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "portioning_activities_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "portioning_activities_organizationId_folio_createdAt_idx" ON "portioning_activities"("organizationId", "folio", "createdAt");

ALTER TABLE "portioning_activities" ADD CONSTRAINT "portioning_activities_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "portioning_activities" ADD CONSTRAINT "portioning_activities_sucursalId_fkey" FOREIGN KEY ("sucursalId") REFERENCES "sucursales"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "portioning_activities" ADD CONSTRAINT "portioning_activities_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
