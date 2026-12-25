-- El permiso con caducidad para consolidar, y hasta donde se llego la ultima vez.
ALTER TABLE "analytics_conexiones" ADD COLUMN "consolidandoDesde" TIMESTAMP(3);
ALTER TABLE "analytics_conexiones" ADD COLUMN "consolidadoHasta" DATE;
