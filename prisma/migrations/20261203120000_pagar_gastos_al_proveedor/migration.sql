-- Un abono ahora puede ir a un gasto, no solo a un folio de compra.
--
-- Pagos a proveedores se construyo sobre folios, y un gasto (renta, nomina, el garrafon de
-- agua) no tiene folio porque no pasa por el flujo de compras. Por eso los gastos capturados
-- no aparecian en Pagos ni se podian pagar desde ahi.
ALTER TABLE "supplier_payments" ADD COLUMN "expenseId" TEXT;

CREATE INDEX "supplier_payments_expenseId_idx" ON "supplier_payments"("expenseId");

-- SET NULL y no CASCADE: si alguien borra un gasto, el dinero que ya salio no se borra con el.
-- El abono queda como adelanto a cuenta del proveedor, que es lo que de verdad paso.
ALTER TABLE "supplier_payments"
  ADD CONSTRAINT "supplier_payments_expenseId_fkey"
  FOREIGN KEY ("expenseId") REFERENCES "expenses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Un abono se aplica a UN documento: o a un folio, o a un gasto, o a nada (adelanto a cuenta).
-- Si vinieran los dos, el saldo del folio y el del gasto contarian el mismo dinero dos veces.
ALTER TABLE "supplier_payments"
  ADD CONSTRAINT "supplier_payment_un_solo_destino"
  CHECK ("folio" IS NULL OR "expenseId" IS NULL);
