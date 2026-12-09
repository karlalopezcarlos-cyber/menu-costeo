-- Almacenes dentro de FONDO (base del modulo de existencias).
--
-- El catalogo es del negocio y la pertenencia es por sucursal. El saldo por almacen NO vive
-- aqui: se sigue reconstruyendo desde el ultimo conteo mas los movimientos, igual que hoy.
-- Esta migracion no mueve una sola existencia: los almacenes nacen vacios y el reparto se
-- hace a mano, levantando un conteo por almacen.

CREATE TABLE IF NOT EXISTS "warehouses" (
    "id"             TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name"           TEXT NOT NULL,
    "archivedAt"     TIMESTAMP(3),
    "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "warehouses_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "warehouses_organizationId_name_key"
    ON "warehouses"("organizationId", "name");
CREATE INDEX IF NOT EXISTS "warehouses_organizationId_idx"
    ON "warehouses"("organizationId");

CREATE TABLE IF NOT EXISTS "warehouse_sucursales" (
    "id"          TEXT NOT NULL,
    "warehouseId" TEXT NOT NULL,
    "sucursalId"  TEXT NOT NULL,
    "createdAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "warehouse_sucursales_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "warehouse_sucursales_warehouseId_sucursalId_key"
    ON "warehouse_sucursales"("warehouseId", "sucursalId");
CREATE INDEX IF NOT EXISTS "warehouse_sucursales_sucursalId_idx"
    ON "warehouse_sucursales"("sucursalId");

-- A donde se descuenta lo que no dice de cual almacen sale.
ALTER TABLE "sucursales" ADD COLUMN IF NOT EXISTS "defaultWarehouseId" TEXT;

DO $$ BEGIN
    ALTER TABLE "warehouses" ADD CONSTRAINT "warehouses_organizationId_fkey"
        FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE "warehouse_sucursales" ADD CONSTRAINT "warehouse_sucursales_warehouseId_fkey"
        FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE "warehouse_sucursales" ADD CONSTRAINT "warehouse_sucursales_sucursalId_fkey"
        FOREIGN KEY ("sucursalId") REFERENCES "sucursales"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE "sucursales" ADD CONSTRAINT "sucursales_defaultWarehouseId_fkey"
        FOREIGN KEY ("defaultWarehouseId") REFERENCES "warehouses"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
