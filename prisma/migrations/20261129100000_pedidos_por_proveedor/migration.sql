-- Pedidos por proveedor y la orden de compra impresa.
--
-- Columnas nuevas en lo que ya existe (todas opcionales, salvo la moneda que trae valor por
-- omision) y una tabla nueva: la lista de lo que cada sucursal le pide a cada proveedor, que
-- es la memoria que permite armar un pedido eligiendo nada mas al proveedor.
--
-- Igual que las anteriores, NO incluye la deriva que arrastra produccion (playing_with_neon,
-- tres indices creados a mano y dos llaves foraneas con otro onDelete): limpiarla es una
-- decision aparte.

-- AlterTable
ALTER TABLE "purchase_order_items" ADD COLUMN     "supplierCode" TEXT,
ADD COLUMN     "unitPrice" DECIMAL(14,4);

-- AlterTable
ALTER TABLE "purchase_orders" ADD COLUMN     "currency" TEXT NOT NULL DEFAULT 'Pesos',
ADD COLUMN     "deliverToName" TEXT,
ADD COLUMN     "deliveryWindow" TEXT,
ADD COLUMN     "expectedDate" DATE,
ADD COLUMN     "paymentTerms" TEXT,
ADD COLUMN     "shippingMethod" TEXT;

-- AlterTable
ALTER TABLE "sucursales" ADD COLUMN     "defaultDeliverToName" TEXT,
ADD COLUMN     "defaultDeliveryWindow" TEXT,
ADD COLUMN     "defaultShippingMethod" TEXT,
ADD COLUMN     "deliveryAddress" TEXT,
ADD COLUMN     "fiscalAddress" TEXT,
ADD COLUMN     "orderPhone" TEXT;

-- AlterTable
ALTER TABLE "suppliers" ADD COLUMN     "code" TEXT;

-- CreateTable
CREATE TABLE "supplier_order_lines" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "sucursalId" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "defaultQuantity" DECIMAL(14,4),
    "presentationLabel" TEXT,
    "supplierCode" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "timesOrdered" INTEGER NOT NULL DEFAULT 0,
    "lastOrderedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "supplier_order_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "supplier_order_lines_sucursalId_supplierId_idx" ON "supplier_order_lines"("sucursalId", "supplierId");

-- CreateIndex
CREATE INDEX "supplier_order_lines_productId_idx" ON "supplier_order_lines"("productId");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_order_lines_sucursalId_supplierId_productId_key" ON "supplier_order_lines"("sucursalId", "supplierId", "productId");

-- AddForeignKey
ALTER TABLE "supplier_order_lines" ADD CONSTRAINT "supplier_order_lines_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_order_lines" ADD CONSTRAINT "supplier_order_lines_sucursalId_fkey" FOREIGN KEY ("sucursalId") REFERENCES "sucursales"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_order_lines" ADD CONSTRAINT "supplier_order_lines_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "suppliers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_order_lines" ADD CONSTRAINT "supplier_order_lines_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;
