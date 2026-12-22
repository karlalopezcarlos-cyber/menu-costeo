-- Cierre de periodo: hasta que dia se congelan las cifras de una sucursal.
--
-- Nadie queda cerrado al aplicar esto. La tabla nace vacia y una sucursal sin renglones no
-- tiene candado, que es exactamente como se comporta la app hoy.

ALTER TYPE "UserPermission" ADD VALUE IF NOT EXISTS 'CLOSE_PERIOD';

CREATE TABLE "cierres_de_periodo" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "sucursalId" TEXT NOT NULL,
    "hasta" DATE NOT NULL,
    "comentario" TEXT,
    "cerradoPorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reabiertoEn" TIMESTAMP(3),
    "reabiertoPorId" TEXT,
    "motivo" TEXT,

    CONSTRAINT "cierres_de_periodo_pkey" PRIMARY KEY ("id")
);

-- El indice que contesta la pregunta que se hace en CADA captura: cual es el candado vigente
-- de esta sucursal. Sin el, cada compra, gasto o venta provocaria un recorrido de la tabla.
CREATE INDEX "cierres_de_periodo_sucursalId_reabiertoEn_idx" ON "cierres_de_periodo"("sucursalId", "reabiertoEn");
CREATE INDEX "cierres_de_periodo_organizationId_idx" ON "cierres_de_periodo"("organizationId");

ALTER TABLE "cierres_de_periodo" ADD CONSTRAINT "cierres_de_periodo_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "cierres_de_periodo" ADD CONSTRAINT "cierres_de_periodo_sucursalId_fkey" FOREIGN KEY ("sucursalId") REFERENCES "sucursales"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "cierres_de_periodo" ADD CONSTRAINT "cierres_de_periodo_cerradoPorId_fkey" FOREIGN KEY ("cerradoPorId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "cierres_de_periodo" ADD CONSTRAINT "cierres_de_periodo_reabiertoPorId_fkey" FOREIGN KEY ("reabiertoPorId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
