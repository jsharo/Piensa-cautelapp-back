-- El cierre de una emergencia exige el informe del estado del paciente.

UPDATE "alerta"
SET "estado_paciente" = 'Sin informe registrado'
WHERE "tipo" = 'EMERGENCIA'
  AND "estado" = 'FINALIZADO'
  AND ("estado_paciente" IS NULL OR btrim("estado_paciente") = '');

UPDATE "alerta"
SET "estado_paciente" = NULL
WHERE "estado_paciente" IS NOT NULL
  AND btrim("estado_paciente") = '';

ALTER TABLE "alerta"
  ADD CONSTRAINT "alerta_informe_chk" CHECK (
    "estado_paciente" IS NULL
    OR char_length(btrim("estado_paciente")) > 0
  );

ALTER TABLE "alerta"
  ADD CONSTRAINT "alerta_emergencia_informe_chk" CHECK (
    "tipo" <> 'EMERGENCIA'
    OR "estado" <> 'FINALIZADO'
    OR (
      "estado_paciente" IS NOT NULL
      AND char_length(btrim("estado_paciente")) > 0
    )
  );

CREATE OR REPLACE FUNCTION tatara_transicion_alerta()
RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD."estado" = 'ESPERANDO' AND NEW."estado" = 'ATENDIENDO' THEN
      RETURN NEW;
    END IF;
    IF OLD."estado" = 'ATENDIENDO' AND NEW."estado" = 'FINALIZADO' THEN
      IF NEW."id_usuario_finaliza" IS DISTINCT FROM OLD."id_usuario_atiende" THEN
        RAISE EXCEPTION 'Solo quien atiende puede finalizar la alerta';
      END IF;
      IF NEW."tipo" = 'EMERGENCIA' AND (NEW."estado_paciente" IS NULL OR btrim(NEW."estado_paciente") = '') THEN
        RAISE EXCEPTION 'El informe del estado del paciente es obligatorio';
      END IF;
      RETURN NEW;
    END IF;
    IF OLD."estado" = NEW."estado" THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Transicion de alerta no permitida';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
