-- Notas de credito del proveedor: el espejo de una compra.
--
-- Karla: "un apartado nuevo de notas de credito, que descuenten inventario y que puedan
-- descontar del flujo".
--
-- Dos clases, porque las dos existen y tratarlas igual rompe el inventario:
--   DEVOLUCION: le regresaste mercancia. Sale del inventario y baja lo que le debes.
--   DESCUENTO:  te facturo de mas. No vuelve nada, el inventario NO se toca, solo baja la deuda.
--
-- Todo es nuevo: no se toca ni una fila de lo que ya existe. Lo unico que cambia en una tabla
-- vieja son dos columnas nulas (el contador de folios y el enlace al ingreso).

ALTER TABLE "organizations" ADD COLUMN IF NOT EXISTS "nextNotaDeCreditoFolio" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "account_movements" ADD COLUMN IF NOT EXISTS "notaDeCreditoId" TEXT;

DO $$ BEGIN
  CREATE TYPE "NotaDeCreditoTipo" AS ENUM ('DEVOLUCION', 'DESCUENTO');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "NotaDeCreditoActivityType" AS ENUM (
    'REGISTRADA', 'RENGLON_AGREGADO', 'RENGLON_EDITADO', 'RENGLON_BORRADO',
    'DATOS_EDITADOS', 'DINERO_DEVUELTO', 'BORRADA'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "notas_de_credito" (
  "id"              TEXT NOT NULL,
  "organizationId"  TEXT NOT NULL,
  "sucursalId"      TEXT NOT NULL,
  "folio"           INTEGER NOT NULL,
  "tipo"            "NotaDeCreditoTipo" NOT NULL,
  "date"            DATE NOT NULL,
  "supplierId"      TEXT NOT NULL,
  "purchaseFolio"   INTEGER,
  "invoiceFolio"    TEXT,
  "comment"         TEXT,
  "createdByUserId" TEXT,
  "createdAt"       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "notas_de_credito_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "nota_de_credito_items" (
  "id"                TEXT NOT NULL,
  "notaId"            TEXT NOT NULL,
  "warehouseId"       TEXT,
  "productId"         TEXT,
  "presentationLabel" TEXT,
  "presentationQty"   DECIMAL(14,4),
  "presentationUnit"  "Unit",
  "amount"            DECIMAL(14,6) NOT NULL,
  "computedUnitCost"  DECIMAL(14,6) NOT NULL DEFAULT 0,
  "ivaRate"           DECIMAL(5,2) NOT NULL DEFAULT 0,
  "iepsRate"          DECIMAL(5,2) NOT NULL DEFAULT 0,
  "comment"           TEXT,
  "sortOrder"         INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "nota_de_credito_items_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "nota_de_credito_documents" (
  "id"           TEXT NOT NULL,
  "notaId"       TEXT NOT NULL,
  "fileName"     TEXT NOT NULL,
  "mimeType"     TEXT NOT NULL,
  "size"         INTEGER NOT NULL,
  "data"         BYTEA NOT NULL,
  "uploadedAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "uploadedById" TEXT,
  CONSTRAINT "nota_de_credito_documents_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "nota_de_credito_activity" (
  "id"              TEXT NOT NULL,
  "notaId"          TEXT NOT NULL,
  "type"            "NotaDeCreditoActivityType" NOT NULL,
  "message"         TEXT NOT NULL,
  "createdByUserId" TEXT,
  "createdAt"       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "nota_de_credito_activity_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "notas_de_credito_organizationId_folio_key" ON "notas_de_credito"("organizationId", "folio");
CREATE INDEX IF NOT EXISTS "notas_de_credito_organizationId_date_idx" ON "notas_de_credito"("organizationId", "date");
CREATE INDEX IF NOT EXISTS "notas_de_credito_sucursalId_date_idx" ON "notas_de_credito"("sucursalId", "date");
CREATE INDEX IF NOT EXISTS "notas_de_credito_organizationId_supplierId_idx" ON "notas_de_credito"("organizationId", "supplierId");
CREATE INDEX IF NOT EXISTS "notas_de_credito_organizationId_purchaseFolio_idx" ON "notas_de_credito"("organizationId", "purchaseFolio");
CREATE INDEX IF NOT EXISTS "notas_de_credito_organizationId_invoiceFolio_idx" ON "notas_de_credito"("organizationId", "invoiceFolio");
CREATE INDEX IF NOT EXISTS "nota_de_credito_items_notaId_idx" ON "nota_de_credito_items"("notaId");
CREATE INDEX IF NOT EXISTS "nota_de_credito_items_productId_idx" ON "nota_de_credito_items"("productId");
CREATE INDEX IF NOT EXISTS "nota_de_credito_items_warehouseId_idx" ON "nota_de_credito_items"("warehouseId");
CREATE INDEX IF NOT EXISTS "nota_de_credito_documents_notaId_idx" ON "nota_de_credito_documents"("notaId");
CREATE INDEX IF NOT EXISTS "nota_de_credito_activity_notaId_createdAt_idx" ON "nota_de_credito_activity"("notaId", "createdAt");
CREATE UNIQUE INDEX IF NOT EXISTS "account_movements_notaDeCreditoId_key" ON "account_movements"("notaDeCreditoId");

DO $$ BEGIN ALTER TABLE "notas_de_credito" ADD CONSTRAINT "notas_de_credito_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "notas_de_credito" ADD CONSTRAINT "notas_de_credito_sucursalId_fkey" FOREIGN KEY ("sucursalId") REFERENCES "sucursales"("id") ON DELETE RESTRICT ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "notas_de_credito" ADD CONSTRAINT "notas_de_credito_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "notas_de_credito" ADD CONSTRAINT "notas_de_credito_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN ALTER TABLE "nota_de_credito_items" ADD CONSTRAINT "nota_de_credito_items_notaId_fkey" FOREIGN KEY ("notaId") REFERENCES "notas_de_credito"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "nota_de_credito_items" ADD CONSTRAINT "nota_de_credito_items_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE SET NULL ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "nota_de_credito_items" ADD CONSTRAINT "nota_de_credito_items_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN ALTER TABLE "nota_de_credito_documents" ADD CONSTRAINT "nota_de_credito_documents_notaId_fkey" FOREIGN KEY ("notaId") REFERENCES "notas_de_credito"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "nota_de_credito_documents" ADD CONSTRAINT "nota_de_credito_documents_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN ALTER TABLE "nota_de_credito_activity" ADD CONSTRAINT "nota_de_credito_activity_notaId_fkey" FOREIGN KEY ("notaId") REFERENCES "notas_de_credito"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "nota_de_credito_activity" ADD CONSTRAINT "nota_de_credito_activity_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN ALTER TABLE "account_movements" ADD CONSTRAINT "account_movements_notaDeCreditoId_fkey" FOREIGN KEY ("notaDeCreditoId") REFERENCES "notas_de_credito"("id") ON DELETE SET NULL ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- El origen del movimiento, para cuando el proveedor regresa el dinero en vez de dejarlo a
-- cuenta. IF NOT EXISTS porque esta migracion tiene que poder correrse dos veces.
ALTER TYPE "MovementOrigin" ADD VALUE IF NOT EXISTS 'NOTA_DE_CREDITO';
