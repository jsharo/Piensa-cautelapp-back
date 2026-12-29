CREATE INDEX "alerta_tipo_creada_en_idx" ON "alerta"("tipo", "creada_en" DESC);
CREATE INDEX "alerta_estado_idx" ON "alerta"("estado");

UPDATE "alerta"
SET "mensaje" = (
  SELECT "adulto_mayor"."nombre" || ' necesita ayuda.'
  FROM "adulto_mayor"
  WHERE "adulto_mayor"."id_adulto" = "alerta"."id_adulto"
)
WHERE "tipo" = 'AYUDA'
  AND (
    "mensaje" IS NULL
    OR "mensaje" ILIKE '%caído%'
    OR "mensaje" ILIKE '%caido%'
  );
