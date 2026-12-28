-- Bonificaciones: la mercancia que el proveedor regala.
--
-- NO TOCA UN SOLO DATO EXISTENTE. Son tres tablas nuevas y una columna de contador: nada de lo
-- que hoy existe cambia de forma ni de valor, y mientras nadie capture una bonificacion todas
-- las pantallas dan exactamente los mismos numeros que antes.
--
-- Son tablas aparte de "purchases" a proposito, y esa es la decision que sostiene lo demas: una
-- compra se lee desde una veintena de lugares --el costo del producto, la cuenta por pagar del
-- proveedor, las compras del Estado de Resultados, la alerta de precios-- y en todos ellos una
-- bonificacion estaria mal. Con una bandera dentro de "purchases" habria que acordarse de
-- excluirla en los veinte, y el dia que a uno se le olvidara, el regalo se volveria deuda con el
-- proveedor o le bajaria el costo al producto sin que nadie lo note.

-- Serie de folios propia (BON-0001), no la de compras: compartirla haria que la serie de
-- compras saltara numeros sin que nada los explique.
ALTER TABLE "organizations" ADD COLUMN IF NOT EXISTS "nextBonificacionFolio" INTEGER NOT NULL DEFAULT 1;

DO $$ BEGIN
    CREATE TYPE "BonificacionActivityType" AS ENUM ('REGISTRADA', 'RENGLON_AGREGADO', 'RENGLON_EDITADO', 'RENGLON_BORRADO', 'DATOS_EDITADOS', 'BORRADA');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Un renglon por producto, igual que una compra: los capturados en un mismo envio del formulario
-- comparten folio. Sin tasas de impuesto, porque no genera cuenta por pagar: no hay IVA que
-- acreditar ni IEPS que trasladar.
CREATE TABLE IF NOT EXISTS "bonificaciones" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "sucursalId" TEXT NOT NULL,
    "warehouseId" TEXT,
    "folio" INTEGER NOT NULL,
    "productId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "presentationLabel" TEXT NOT NULL,
    "presentationQty" DECIMAL(14,4) NOT NULL,
    "presentationUnit" "Unit" NOT NULL,
    "totalPrice" DECIMAL(14,6) NOT NULL DEFAULT 0,
    "computedUnitCost" DECIMAL(14,6) NOT NULL DEFAULT 0,
    "supplierId" TEXT,
    "invoiceFolio" TEXT,
    "comment" TEXT,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bonificaciones_pkey" PRIMARY KEY ("id")
);

-- La evidencia: el PDF (o la foto) del papel con que llego. Por folio y no por renglon, igual
-- que el documento de una compra: el papel es de la bonificacion entera.
CREATE TABLE IF NOT EXISTS "bonificacion_documents" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "sucursalId" TEXT NOT NULL,
    "folio" INTEGER NOT NULL,
    "mimeType" TEXT NOT NULL,
    "nombre" TEXT,
    "contenido" BYTEA NOT NULL,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bonificacion_documents_pkey" PRIMARY KEY ("id")
);

-- Quien la registro, quien le movio algo despues y a que hora. Esto mueve existencia de verdad,
-- y una entrada de mercancia que nadie pago es justo la que hay que poder explicar despues.
CREATE TABLE IF NOT EXISTS "bonificacion_activities" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "sucursalId" TEXT NOT NULL,
    "folio" INTEGER NOT NULL,
    "type" "BonificacionActivityType" NOT NULL,
    "message" TEXT NOT NULL,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bonificacion_activities_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "bonificaciones_organizationId_folio_idx" ON "bonificaciones"("organizationId", "folio");
CREATE INDEX IF NOT EXISTS "bonificaciones_organizationId_invoiceFolio_idx" ON "bonificaciones"("organizationId", "invoiceFolio");
CREATE INDEX IF NOT EXISTS "bonificaciones_organizationId_date_idx" ON "bonificaciones"("organizationId", "date");
CREATE INDEX IF NOT EXISTS "bonificaciones_sucursalId_date_idx" ON "bonificaciones"("sucursalId", "date");
CREATE INDEX IF NOT EXISTS "bonificaciones_productId_idx" ON "bonificaciones"("productId");
CREATE INDEX IF NOT EXISTS "bonificaciones_supplierId_idx" ON "bonificaciones"("supplierId");
CREATE INDEX IF NOT EXISTS "bonificaciones_warehouseId_idx" ON "bonificaciones"("warehouseId");
CREATE INDEX IF NOT EXISTS "bonificacion_documents_organizationId_folio_idx" ON "bonificacion_documents"("organizationId", "folio");
CREATE INDEX IF NOT EXISTS "bonificacion_activities_organizationId_folio_createdAt_idx" ON "bonificacion_activities"("organizationId", "folio", "createdAt");

DO $$ BEGIN
    ALTER TABLE "bonificaciones" ADD CONSTRAINT "bonificaciones_organizationId_fkey"
        FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE "bonificaciones" ADD CONSTRAINT "bonificaciones_sucursalId_fkey"
        FOREIGN KEY ("sucursalId") REFERENCES "sucursales"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE "bonificaciones" ADD CONSTRAINT "bonificaciones_warehouseId_fkey"
        FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE "bonificaciones" ADD CONSTRAINT "bonificaciones_productId_fkey"
        FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE "bonificaciones" ADD CONSTRAINT "bonificaciones_supplierId_fkey"
        FOREIGN KEY ("supplierId") REFERENCES "suppliers"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE "bonificaciones" ADD CONSTRAINT "bonificaciones_createdByUserId_fkey"
        FOREIGN KEY ("createdByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE "bonificacion_documents" ADD CONSTRAINT "bonificacion_documents_organizationId_fkey"
        FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE "bonificacion_documents" ADD CONSTRAINT "bonificacion_documents_sucursalId_fkey"
        FOREIGN KEY ("sucursalId") REFERENCES "sucursales"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE "bonificacion_documents" ADD CONSTRAINT "bonificacion_documents_createdByUserId_fkey"
        FOREIGN KEY ("createdByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE "bonificacion_activities" ADD CONSTRAINT "bonificacion_activities_organizationId_fkey"
        FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE "bonificacion_activities" ADD CONSTRAINT "bonificacion_activities_sucursalId_fkey"
        FOREIGN KEY ("sucursalId") REFERENCES "sucursales"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE "bonificacion_activities" ADD CONSTRAINT "bonificacion_activities_createdByUserId_fkey"
        FOREIGN KEY ("createdByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
