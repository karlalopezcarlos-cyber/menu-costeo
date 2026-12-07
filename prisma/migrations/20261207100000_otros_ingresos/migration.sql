-- Otros ingresos: dinero que entra y que no es venta (renta de un local, aceite usado,
-- reembolsos). Se captura sin IVA, igual que una compra o un gasto, y cae en un grupo del
-- reporte como cae una venta. Cuando se elige cuenta, entra tambien como movimiento.

-- AlterEnum
ALTER TYPE "Panel" ADD VALUE IF NOT EXISTS 'OTHER_INCOME';
ALTER TYPE "MovementOrigin" ADD VALUE IF NOT EXISTS 'OTRO_INGRESO';

-- CreateTable
CREATE TABLE "otros_ingresos" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "sucursalId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "concept" TEXT NOT NULL,
    "costGroupId" TEXT,
    "amount" DECIMAL(14,2) NOT NULL,
    "ivaRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "invoiceFolio" TEXT,
    "comment" TEXT,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "otros_ingresos_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "otros_ingresos_sucursalId_date_idx" ON "otros_ingresos"("sucursalId", "date");
CREATE INDEX "otros_ingresos_organizationId_date_idx" ON "otros_ingresos"("organizationId", "date");
CREATE INDEX "otros_ingresos_costGroupId_idx" ON "otros_ingresos"("costGroupId");

-- AddForeignKey
ALTER TABLE "otros_ingresos" ADD CONSTRAINT "otros_ingresos_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "otros_ingresos" ADD CONSTRAINT "otros_ingresos_sucursalId_fkey" FOREIGN KEY ("sucursalId") REFERENCES "sucursales"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "otros_ingresos" ADD CONSTRAINT "otros_ingresos_costGroupId_fkey" FOREIGN KEY ("costGroupId") REFERENCES "cost_groups"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "otros_ingresos" ADD CONSTRAINT "otros_ingresos_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- El movimiento con que entro el dinero. Uno a uno, como el egreso de un gasto: el ingreso y su
-- entrada a la cuenta son el mismo hecho, y se borran juntos.
ALTER TABLE "account_movements" ADD COLUMN "otroIngresoId" TEXT;
CREATE UNIQUE INDEX "account_movements_otroIngresoId_key" ON "account_movements"("otroIngresoId");
ALTER TABLE "account_movements" ADD CONSTRAINT "account_movements_otroIngresoId_fkey" FOREIGN KEY ("otroIngresoId") REFERENCES "otros_ingresos"("id") ON DELETE SET NULL ON UPDATE CASCADE;
