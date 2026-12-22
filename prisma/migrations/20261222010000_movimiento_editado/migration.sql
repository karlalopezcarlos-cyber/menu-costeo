-- Un tipo de bitacora para "corrigieron un gasto y su salida de dinero siguio al cambio".
--
-- Hace falta porque ahora un gasto se puede editar desde Gastos > Por factura, y cambiarle el
-- importe mueve el egreso que lo pago. Guardarlo como MOVIMIENTO_CREADO diria que nacio un
-- movimiento que no nacio, y la bitacora de las cuentas es justo donde eso no se vale: es el
-- unico lugar donde se ve quien movio dinero.
ALTER TYPE "AccountActivityType" ADD VALUE IF NOT EXISTS 'MOVIMIENTO_EDITADO';
