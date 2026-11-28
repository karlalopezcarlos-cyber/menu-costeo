-- Cuentas: donde vive el dinero.
--
-- Cuatro tablas nuevas y ningun cambio a lo que ya existe, salvo el panel ACCOUNTS en el
-- catalogo de permisos. Las cuentas y sus movimientos no tocan compras, gastos ni ventas: se
-- ligan a ellos con llaves opcionales, de modo que la app funciona igual si nadie usa el modulo.
--
-- Esta migracion NO incluye la deriva que arrastra produccion (la tabla de ejemplo
-- playing_with_neon, tres indices creados a mano y dos llaves foraneas con otro onDelete).
-- El diff la propone cada vez; limpiarla es una decision aparte y deliberada, no algo que
-- deba colarse en la migracion de otra cosa.

-- CreateEnum
CREATE TYPE "AccountKind" AS ENUM ('EFECTIVO', 'BANCO');

-- CreateEnum
CREATE TYPE "MovementDirection" AS ENUM ('INGRESO', 'EGRESO');

-- CreateEnum
CREATE TYPE "MovementOrigin" AS ENUM ('VENTA', 'GASTO', 'PAGO_PROVEEDOR', 'TRASPASO', 'AJUSTE');

-- CreateEnum
CREATE TYPE "AccountActivityType" AS ENUM ('CUENTA_CREADA', 'CUENTA_EDITADA', 'CUENTA_ARCHIVADA', 'MOVIMIENTO_CREADO', 'MOVIMIENTO_BORRADO', 'TRASPASO', 'DEPOSITO_VENTA', 'DEPOSITO_BORRADO', 'CONCILIACION');

-- AlterEnum
ALTER TYPE "Panel" ADD VALUE 'ACCOUNTS';

-- CreateTable
CREATE TABLE "accounts" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "sucursalId" TEXT,
    "name" TEXT NOT NULL,
    "kind" "AccountKind" NOT NULL,
    "bank" TEXT,
    "last4" TEXT,
    "openingBalance" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "openingDate" DATE NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "account_movements" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "sucursalId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "direction" "MovementDirection" NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "origin" "MovementOrigin" NOT NULL,
    "concept" TEXT NOT NULL,
    "note" TEXT,
    "transferGroupId" TEXT,
    "saleDepositId" TEXT,
    "expenseId" TEXT,
    "supplierPaymentId" TEXT,
    "reconciledAt" TIMESTAMP(3),
    "reconciledByUserId" TEXT,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "account_movements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sale_deposits" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "sucursalId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "saleTotal" DECIMAL(14,2) NOT NULL,
    "commission" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "commissionExpenseId" TEXT,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sale_deposits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "account_activities" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "sucursalId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "type" "AccountActivityType" NOT NULL,
    "message" TEXT NOT NULL,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "account_activities_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "accounts_organizationId_isActive_idx" ON "accounts"("organizationId", "isActive");

-- CreateIndex
CREATE INDEX "accounts_sucursalId_idx" ON "accounts"("sucursalId");

-- CreateIndex
CREATE UNIQUE INDEX "accounts_organizationId_sucursalId_name_key" ON "accounts"("organizationId", "sucursalId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "account_movements_expenseId_key" ON "account_movements"("expenseId");

-- CreateIndex
CREATE UNIQUE INDEX "account_movements_supplierPaymentId_key" ON "account_movements"("supplierPaymentId");

-- CreateIndex
CREATE INDEX "account_movements_accountId_date_idx" ON "account_movements"("accountId", "date");

-- CreateIndex
CREATE INDEX "account_movements_organizationId_date_idx" ON "account_movements"("organizationId", "date");

-- CreateIndex
CREATE INDEX "account_movements_transferGroupId_idx" ON "account_movements"("transferGroupId");

-- CreateIndex
CREATE INDEX "account_movements_saleDepositId_idx" ON "account_movements"("saleDepositId");

-- CreateIndex
CREATE INDEX "account_movements_accountId_reconciledAt_idx" ON "account_movements"("accountId", "reconciledAt");

-- CreateIndex
CREATE UNIQUE INDEX "sale_deposits_commissionExpenseId_key" ON "sale_deposits"("commissionExpenseId");

-- CreateIndex
CREATE INDEX "sale_deposits_sucursalId_date_idx" ON "sale_deposits"("sucursalId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "sale_deposits_organizationId_sucursalId_date_key" ON "sale_deposits"("organizationId", "sucursalId", "date");

-- CreateIndex
CREATE INDEX "account_activities_accountId_createdAt_idx" ON "account_activities"("accountId", "createdAt");

-- CreateIndex
CREATE INDEX "account_activities_organizationId_createdAt_idx" ON "account_activities"("organizationId", "createdAt");

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_sucursalId_fkey" FOREIGN KEY ("sucursalId") REFERENCES "sucursales"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "account_movements" ADD CONSTRAINT "account_movements_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "account_movements" ADD CONSTRAINT "account_movements_sucursalId_fkey" FOREIGN KEY ("sucursalId") REFERENCES "sucursales"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "account_movements" ADD CONSTRAINT "account_movements_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "account_movements" ADD CONSTRAINT "account_movements_saleDepositId_fkey" FOREIGN KEY ("saleDepositId") REFERENCES "sale_deposits"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "account_movements" ADD CONSTRAINT "account_movements_expenseId_fkey" FOREIGN KEY ("expenseId") REFERENCES "expenses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "account_movements" ADD CONSTRAINT "account_movements_supplierPaymentId_fkey" FOREIGN KEY ("supplierPaymentId") REFERENCES "supplier_payments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "account_movements" ADD CONSTRAINT "account_movements_reconciledByUserId_fkey" FOREIGN KEY ("reconciledByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "account_movements" ADD CONSTRAINT "account_movements_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_deposits" ADD CONSTRAINT "sale_deposits_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_deposits" ADD CONSTRAINT "sale_deposits_sucursalId_fkey" FOREIGN KEY ("sucursalId") REFERENCES "sucursales"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_deposits" ADD CONSTRAINT "sale_deposits_commissionExpenseId_fkey" FOREIGN KEY ("commissionExpenseId") REFERENCES "expenses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_deposits" ADD CONSTRAINT "sale_deposits_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "account_activities" ADD CONSTRAINT "account_activities_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "account_activities" ADD CONSTRAINT "account_activities_sucursalId_fkey" FOREIGN KEY ("sucursalId") REFERENCES "sucursales"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "account_activities" ADD CONSTRAINT "account_activities_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "account_activities" ADD CONSTRAINT "account_activities_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
