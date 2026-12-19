-- Lo mismo que se le hizo al monto de un gasto, para los otros dos numeros de la app que
-- tampoco se teclean sino que se derivan de un papel.
--
-- El subtotal de una compra: la nota dice $255.00 con IVA y lo que se guarda es 219.827586...
-- Con dos decimales quedaba en 219.83, y al reconstruir el total daba $255.00 por suerte; con
-- otros montos --13.8% de los totales posibles al 16%-- daba un centavo de mas o de menos. Se
-- nota mas desde que la captura de compras pide el total con IVA en vez del subtotal.
--
-- El monto de un otro ingreso tiene exactamente la misma forma, y la tabla esta vacia.
--
-- Seis decimales es la precision que ya usan computedUnitCost y currentUnitCost. purchases
-- tiene 2,698 renglones y el subtotal mas alto es 85,615.63, muy por debajo de los
-- 99,999,999.999999 que caben en DECIMAL(14,6).
ALTER TABLE "purchases" ALTER COLUMN "totalPrice" TYPE DECIMAL(14,6);
ALTER TABLE "otros_ingresos" ALTER COLUMN "amount" TYPE DECIMAL(14,6);
