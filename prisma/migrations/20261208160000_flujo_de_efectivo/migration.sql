-- Estado de flujo de efectivo: de donde salio y a donde se fue el dinero de cada cuenta en un
-- periodo. No necesita tablas nuevas para los numeros: todo sale de "account_movements", que
-- ya trae el origen de cada peso. Lo unico que Fondo no puede saber es cuanto habia de verdad
-- al final del dia, y eso es lo que guarda la tabla de aqui abajo.

-- AlterEnum
ALTER TYPE "Panel" ADD VALUE IF NOT EXISTS 'CASH_FLOW';

-- CreateTable
CREATE TABLE "arqueos_de_cuenta" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "sucursalId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "note" TEXT,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "arqueos_de_cuenta_pkey" PRIMARY KEY ("id")
);

-- Un solo arqueo por cuenta y por dia: volver a capturarlo corrige el anterior en vez de
-- agregar un segundo que nadie sabria cual es el bueno.
CREATE UNIQUE INDEX "arqueos_de_cuenta_accountId_date_key" ON "arqueos_de_cuenta"("accountId", "date");
CREATE INDEX "arqueos_de_cuenta_organizationId_date_idx" ON "arqueos_de_cuenta"("organizationId", "date");

-- AddForeignKey
ALTER TABLE "arqueos_de_cuenta" ADD CONSTRAINT "arqueos_de_cuenta_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "arqueos_de_cuenta" ADD CONSTRAINT "arqueos_de_cuenta_sucursalId_fkey" FOREIGN KEY ("sucursalId") REFERENCES "sucursales"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- En cascada: el arqueo es un dato DE la cuenta, no tiene sentido sin ella.
ALTER TABLE "arqueos_de_cuenta" ADD CONSTRAINT "arqueos_de_cuenta_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "arqueos_de_cuenta" ADD CONSTRAINT "arqueos_de_cuenta_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
