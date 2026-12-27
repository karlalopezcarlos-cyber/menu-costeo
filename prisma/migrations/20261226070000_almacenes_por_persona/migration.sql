-- Que almacenes de su sucursal puede ver y usar cada persona, y un permiso para delegar el
-- catalogo de almacenes sin regalar todo lo demas que el dueno puede.
--
-- LA TABLA NACE VACIA Y ASI SE QUEDA HASTA QUE ALGUIEN MARQUE A ALGUIEN. Esto no es un
-- pendiente: una lista vacia quiere decir TODOS. Por eso aplicar esta migracion no le cambia
-- nada a nadie en las 15 sucursales. La regla contraria --vacio igual a ninguno-- habria
-- dejado ciego a todo el mundo el dia del despliegue.

-- Permiso nuevo. Crear un almacen o apagarlo mueve donde vive la existencia del negocio
-- entero, asi que hasta hoy solo lo podia el dueno. Va marcado como "solo explicito" en el
-- codigo: ni siquiera un encargado lo hereda, hay que darselo a mano.
ALTER TYPE "UserPermission" ADD VALUE IF NOT EXISTS 'MANAGE_WAREHOUSES';

CREATE TABLE "user_warehouses" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "warehouseId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_warehouses_pkey" PRIMARY KEY ("id")
);

-- Misma forma que user_sucursales, que es la tabla hermana: una marca no se puede repetir, y
-- se consulta por los dos lados (los almacenes de una persona al armar su sesion, y la gente
-- de un almacen al pintar el formulario de usuarios).
CREATE UNIQUE INDEX "user_warehouses_userId_warehouseId_key"
    ON "user_warehouses"("userId", "warehouseId");
CREATE INDEX "user_warehouses_userId_idx" ON "user_warehouses"("userId");
CREATE INDEX "user_warehouses_warehouseId_idx" ON "user_warehouses"("warehouseId");

-- En cascada de los dos lados: borrar una persona o un almacen no deja marcas colgando. Un
-- almacen igual casi nunca se borra -se apaga- pero si se borra, la marca ya no significa nada.
ALTER TABLE "user_warehouses" ADD CONSTRAINT "user_warehouses_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "user_warehouses" ADD CONSTRAINT "user_warehouses_warehouseId_fkey"
    FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE CASCADE ON UPDATE CASCADE;
