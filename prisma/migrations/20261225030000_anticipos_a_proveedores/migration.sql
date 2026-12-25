-- Un anticipo es un SupplierPayment sin folio y sin gasto: dinero entregado antes de que
-- existiera el papel. Eso ya existia. Lo que faltaba era poder repartirlo despues.
--
-- Una APLICACION es un abono a un folio (o a un gasto) que trae `fromAdvanceId`: no es dinero
-- nuevo, es un pedazo del anticipo que se le asigna a ese documento.
ALTER TABLE "supplier_payments" ADD COLUMN "fromAdvanceId" TEXT;

-- RESTRICT y no CASCADE: borrar un anticipo que ya se repartio dejaria folios cobrados sin con
-- que. Que truene aqui es el ultimo seguro; la pantalla lo impide antes y con un mensaje claro.
ALTER TABLE "supplier_payments"
  ADD CONSTRAINT "supplier_payments_fromAdvanceId_fkey"
  FOREIGN KEY ("fromAdvanceId") REFERENCES "supplier_payments"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "supplier_payments_fromAdvanceId_idx" ON "supplier_payments"("fromAdvanceId");

-- Un anticipo no puede salir de otro anticipo: lo que sale de un anticipo siempre aterriza en
-- un documento. Sin esto se podrian encadenar entre si y la suma de lo disponible se iria en
-- circulos.
ALTER TABLE "supplier_payments"
  ADD CONSTRAINT "supplier_payments_aplicacion_aterriza"
  CHECK ("fromAdvanceId" IS NULL OR "folio" IS NOT NULL OR "expenseId" IS NOT NULL);
