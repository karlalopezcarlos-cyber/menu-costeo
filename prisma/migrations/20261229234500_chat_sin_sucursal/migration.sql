-- FondoChat: una conversacion directa deja de pertenecer a una sucursal.
--
-- Atada a la sucursal, quien trabaja en dos --11 de las 25 personas activas-- acababa con un
-- hilo distinto en cada una, y los mensajes se le perdian segun que sucursal tuviera elegida
-- arriba. Gerardo y David llegaron a tener DOS conversaciones entre ellos, con ocho mensajes de
-- cada lado, sin saberlo.
--
-- El GRUPO si conserva su sucursal: eso es exactamente lo que es.
--
-- Esta migracion SI mueve datos --mensajes de verdad-- asi que va en pasos chicos y cada uno
-- dice que hace. Nada se borra: los mensajes de los hilos repetidos se mudan al mas viejo.

-- 1. La columna admite nulo, que es lo que va a traer una directa.
ALTER TABLE "conversaciones" ALTER COLUMN "sucursalId" DROP NOT NULL;

-- 2. Juntar los hilos repetidos: para cada pareja con mas de una conversacion, gana la mas
--    vieja y las demas le entregan todo. Se compara por el CONJUNTO de participantes, que es lo
--    que de verdad identifica una directa.
WITH parejas AS (
  SELECT c.id,
         c."createdAt",
         (SELECT array_agg(p."userId" ORDER BY p."userId")
            FROM "conversacion_participantes" p
           WHERE p."conversacionId" = c.id) AS gente
    FROM "conversaciones" c
   WHERE c."esGrupo" = false
),
ganadoras AS (
  SELECT DISTINCT ON (gente) id AS ganadora, gente
    FROM parejas
   WHERE gente IS NOT NULL
   ORDER BY gente, "createdAt" ASC, id ASC
),
mudanza AS (
  SELECT p.id AS perdedora, g.ganadora
    FROM parejas p
    JOIN ganadoras g ON g.gente = p.gente
   WHERE p.id <> g.ganadora
)
UPDATE "mensajes" m
   SET "conversacionId" = mu.ganadora
  FROM mudanza mu
 WHERE m."conversacionId" = mu.perdedora;

-- 3. La marca de lectura se queda con la MAS ADELANTADA de las dos. Quedarse con la del hilo
--    que gano haria reaparecer como no leido algo que la persona ya habia leido en el otro.
WITH parejas AS (
  SELECT c.id,
         c."createdAt",
         (SELECT array_agg(p."userId" ORDER BY p."userId")
            FROM "conversacion_participantes" p
           WHERE p."conversacionId" = c.id) AS gente
    FROM "conversaciones" c
   WHERE c."esGrupo" = false
),
ganadoras AS (
  SELECT DISTINCT ON (gente) id AS ganadora, gente
    FROM parejas
   WHERE gente IS NOT NULL
   ORDER BY gente, "createdAt" ASC, id ASC
),
mudanza AS (
  SELECT p.id AS perdedora, g.ganadora
    FROM parejas p
    JOIN ganadoras g ON g.gente = p.gente
   WHERE p.id <> g.ganadora
),
mejor AS (
  SELECT mu.ganadora, pp."userId", MAX(pp."lastReadAt") AS hasta
    FROM mudanza mu
    JOIN "conversacion_participantes" pp ON pp."conversacionId" = mu.perdedora
   GROUP BY mu.ganadora, pp."userId"
)
UPDATE "conversacion_participantes" g
   SET "lastReadAt" = mejor.hasta
  FROM mejor
 WHERE g."conversacionId" = mejor.ganadora
   AND g."userId" = mejor."userId"
   AND mejor.hasta IS NOT NULL
   AND (g."lastReadAt" IS NULL OR g."lastReadAt" < mejor.hasta);

-- 4. Las conversaciones que ya entregaron todo se van. Sus filas de participante se van con
--    ellas por la cascada; los mensajes ya no estan ahi.
WITH parejas AS (
  SELECT c.id,
         c."createdAt",
         (SELECT array_agg(p."userId" ORDER BY p."userId")
            FROM "conversacion_participantes" p
           WHERE p."conversacionId" = c.id) AS gente
    FROM "conversaciones" c
   WHERE c."esGrupo" = false
),
ganadoras AS (
  SELECT DISTINCT ON (gente) id AS ganadora, gente
    FROM parejas
   WHERE gente IS NOT NULL
   ORDER BY gente, "createdAt" ASC, id ASC
)
DELETE FROM "conversaciones" c
 USING parejas p
  JOIN ganadoras g ON g.gente = p.gente
 WHERE c.id = p.id
   AND p.id <> g.ganadora;

-- 5. Y ya sin repetidas, las directas sueltan su sucursal.
UPDATE "conversaciones" SET "sucursalId" = NULL WHERE "esGrupo" = false;
