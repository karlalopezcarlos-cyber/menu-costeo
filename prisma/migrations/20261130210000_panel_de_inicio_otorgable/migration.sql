-- El Panel de inicio pasa a otorgarse como cualquier otro panel.
--
-- Hasta hoy estaba forzado a visible para todo el mundo, y no debia: ahi vive el Estado de
-- Resultados, o sea las ventas y la utilidad del negocio.
--
-- OJO: esta migracion SI escribe renglones, no solo cambia la forma de la base. Y es a
-- proposito. Si no se le agregara el panel a quien ya lo veia, al soltar este cambio todo el
-- personal perderia el Panel de golpe, y a varios habria que devolverselo a mano. Asi, hoy no
-- cambia nada para nadie, y quitarselo a quien no deba verlo queda como una decision tuya,
-- usuario por usuario, en Configuracion -> Usuarios.
--
-- Solo toca a los STAFF: el dueno y el encargado de sucursal tienen todos los paneles sin que se
-- los marquen, asi que su lista da igual.
--
-- Como las anteriores, NO incluye la deriva que arrastra produccion (playing_with_neon, tres
-- indices creados a mano y dos llaves foraneas con otro onDelete): limpiarla es una decision
-- aparte.

UPDATE "users"
SET "allowedPanels" = array_append("allowedPanels", 'DASHBOARD'::"Panel")
WHERE "role" = 'STAFF'
  AND NOT ('DASHBOARD' = ANY ("allowedPanels"));
