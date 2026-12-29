-- Un usuario puede pertenecer a varios grupos. El esquema ya lo permite;
-- esta migración endurece nombre, código e índices de consulta por grupo.

UPDATE "grupo"
SET "nombre" = 'Mi grupo'
WHERE "nombre" IS NULL OR btrim("nombre") = '';

ALTER TABLE "grupo" ALTER COLUMN "nombre" SET DEFAULT 'Mi grupo';
ALTER TABLE "grupo" ALTER COLUMN "nombre" SET NOT NULL;

ALTER TABLE "grupo"
  ADD CONSTRAINT "grupo_nombre_no_vacio"
  CHECK (char_length(btrim("nombre")) BETWEEN 1 AND 80);

ALTER TABLE "grupo"
  ADD CONSTRAINT "grupo_codigo_invitacion_formato"
  CHECK ("codigo_invitacion" ~ '^[0-9a-f]{8}$');

CREATE INDEX "grupo_dispositivo_id_usuario_compartio_idx"
  ON "grupo_dispositivo"("id_usuario_compartio");
