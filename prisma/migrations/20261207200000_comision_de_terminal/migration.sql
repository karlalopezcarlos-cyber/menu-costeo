-- La comision que se queda la terminal de tarjetas, para no tener que sacarla a mano cada dia.
-- Vive en la cuenta y no en la organizacion porque es un dato de ESA terminal: dos bancos
-- cobran distinto, y una comision global se le aplicaria tambien al efectivo.

-- AlterTable
ALTER TABLE "accounts" ADD COLUMN "commissionRate" DECIMAL(5,2) NOT NULL DEFAULT 0;
ALTER TABLE "accounts" ADD COLUMN "commissionCategoryId" TEXT;

-- CreateIndex
CREATE INDEX "accounts_commissionCategoryId_idx" ON "accounts"("commissionCategoryId");

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_commissionCategoryId_fkey" FOREIGN KEY ("commissionCategoryId") REFERENCES "expense_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;
