-- Panel de Existencias: consultar la existencia teorica sin pasar por el Kardex.
--
-- Solo el valor del enum. La pantalla no guarda nada: reconstruye el saldo desde el ultimo
-- conteo mas los movimientos posteriores, con el mismo motor que ya usan Kardex y Rotacion.
ALTER TYPE "Panel" ADD VALUE IF NOT EXISTS 'STOCK';
