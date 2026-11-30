-- El encargado de sucursal: todos los paneles, pero solo con los datos de SUS sucursales.
--
-- Se mete antes de STAFF para que el orden del enum en la base sea el mismo que el del esquema
-- (SUPERADMIN, OWNER, MANAGER, STAFF) y la tabla de usuarios salga ordenada dueno -> encargado
-- -> staff sin tener que acomodarla a mano.
--
-- Nadie cambia de rol con esta migracion: solo queda disponible el valor. Quien es STAFF hoy
-- sigue siendo STAFF.
--
-- Como las anteriores, NO incluye la deriva que arrastra produccion (playing_with_neon, tres
-- indices creados a mano y dos llaves foraneas con otro onDelete): limpiarla es una decision
-- aparte.

-- AlterEnum
ALTER TYPE "Role" ADD VALUE 'MANAGER' BEFORE 'STAFF';
