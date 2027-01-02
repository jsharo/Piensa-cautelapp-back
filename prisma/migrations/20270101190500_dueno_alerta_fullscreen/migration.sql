-- El dueño de cada dispositivo queda siempre en pantalla completa.
-- Si ya tenía notification guardado, se corrige a fullscreen.

UPDATE "preferencia_alerta_dispositivo" AS p
SET
  "alert_mode" = 'FULLSCREEN',
  "updated_at" = CURRENT_TIMESTAMP
FROM "adulto_mayor" AS a
WHERE a."id_dispositivo" = p."id_dispositivo"
  AND a."id_usuario_propietario" = p."id_usuario"
  AND p."alert_mode" = 'NOTIFICATION';
