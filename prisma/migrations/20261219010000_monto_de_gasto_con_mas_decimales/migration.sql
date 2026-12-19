-- El monto de un gasto casi nunca se teclea: se deriva. El recibo dice $500.00 con IVA y lo
-- que se guarda es lo de antes del impuesto, 431.034482758... Con dos decimales eso quedaba
-- como 431.03, y al reconstruir el total daba $499.99: un centavo que no cuadra contra el
-- papel y que nadie puede explicar.
--
-- Seis decimales es la precision que ya usan los otros numeros derivados de la app
-- (currentUnitCost, computedUnitCost). La tabla tiene 162 renglones y el monto mas alto es
-- 610,501.52, muy por debajo de los 99,999,999.999999 que caben en DECIMAL(14,6).
ALTER TABLE "expenses" ALTER COLUMN "amount" TYPE DECIMAL(14,6);
