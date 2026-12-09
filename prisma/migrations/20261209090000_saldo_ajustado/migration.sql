-- Un tipo propio de bitacora para "pusieron el saldo a mano".
--
-- Podria haberse guardado como MOVIMIENTO_CREADO, que es lo que es por debajo, pero entonces
-- la pregunta "quien ha estado cuadrando saldos a mano" se contestaria leyendo renglon por
-- renglon. El control es el punto de la funcion, asi que se puede filtrar.
ALTER TYPE "AccountActivityType" ADD VALUE IF NOT EXISTS 'SALDO_AJUSTADO';
