-- Esquema inicial de Tatara sobre una base vacia.
-- Incluye integridad, indices y reglas que Prisma no expresa solo.

CREATE TYPE "TipoAlerta" AS ENUM ('EMERGENCIA', 'AYUDA');
CREATE TYPE "EstadoAlerta" AS ENUM ('ESPERANDO', 'ATENDIENDO', 'FINALIZADO');
CREATE TYPE "CategoriaAlarma" AS ENUM ('MEDICAMENTO', 'CITA', 'OTRO');

CREATE TABLE "usuario" (
    "id_usuario" SERIAL NOT NULL,
    "nombre" TEXT NOT NULL,
    "nombre_usuario" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "telefono" TEXT NOT NULL,
    "contrasena" TEXT NOT NULL,
    "especialidad" TEXT,
    "foto_url" TEXT,
    "fcm_token" TEXT,
    "token_version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "usuario_pkey" PRIMARY KEY ("id_usuario"),
    CONSTRAINT "usuario_nombre_len" CHECK (char_length("nombre") BETWEEN 1 AND 120),
    CONSTRAINT "usuario_nombre_usuario_len" CHECK (char_length("nombre_usuario") BETWEEN 3 AND 30),
    CONSTRAINT "usuario_token_version_chk" CHECK ("token_version" >= 0)
);

CREATE TABLE "dispositivo" (
    "id_dispositivo" TEXT NOT NULL,
    "online_status" BOOLEAN NOT NULL DEFAULT false,
    "last_seen" TIMESTAMPTZ(3),
    "ultimo_pulso" INTEGER,
    "ultimo_spo2" INTEGER,
    "ultimo_ssid" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "dispositivo_pkey" PRIMARY KEY ("id_dispositivo"),
    CONSTRAINT "dispositivo_pulso_chk" CHECK ("ultimo_pulso" IS NULL OR ("ultimo_pulso" BETWEEN 20 AND 250)),
    CONSTRAINT "dispositivo_spo2_chk" CHECK ("ultimo_spo2" IS NULL OR ("ultimo_spo2" BETWEEN 50 AND 100))
);

CREATE TABLE "adulto_mayor" (
    "id_adulto" SERIAL NOT NULL,
    "id_usuario_propietario" INTEGER NOT NULL,
    "nombre" TEXT NOT NULL,
    "fecha_nacimiento" DATE NOT NULL,
    "afeccion" TEXT,
    "foto_url" TEXT,
    "id_dispositivo" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "adulto_mayor_pkey" PRIMARY KEY ("id_adulto"),
    CONSTRAINT "adulto_nacimiento_chk" CHECK ("fecha_nacimiento" >= DATE '1900-01-01' AND "fecha_nacimiento" <= CURRENT_DATE)
);

CREATE TABLE "alerta" (
    "id_alerta" SERIAL NOT NULL,
    "id_adulto" INTEGER NOT NULL,
    "tipo" "TipoAlerta" NOT NULL,
    "estado" "EstadoAlerta" NOT NULL DEFAULT 'ESPERANDO',
    "pulso" INTEGER,
    "spo2" INTEGER,
    "mensaje" TEXT,
    "creada_en" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atendiendo_en" TIMESTAMPTZ(3),
    "finalizada_en" TIMESTAMPTZ(3),
    "id_usuario_atiende" INTEGER,
    "id_usuario_finaliza" INTEGER,
    "estado_paciente" TEXT,
    CONSTRAINT "alerta_pkey" PRIMARY KEY ("id_alerta"),
    CONSTRAINT "alerta_pulso_chk" CHECK ("pulso" IS NULL OR ("pulso" BETWEEN 20 AND 250)),
    CONSTRAINT "alerta_spo2_chk" CHECK ("spo2" IS NULL OR ("spo2" BETWEEN 50 AND 100)),
    CONSTRAINT "alerta_estado_chk" CHECK (
      ("estado" = 'ESPERANDO' AND "atendiendo_en" IS NULL AND "finalizada_en" IS NULL AND "id_usuario_atiende" IS NULL AND "id_usuario_finaliza" IS NULL)
      OR ("estado" = 'ATENDIENDO' AND "atendiendo_en" IS NOT NULL AND "id_usuario_atiende" IS NOT NULL AND "finalizada_en" IS NULL AND "id_usuario_finaliza" IS NULL)
      OR ("estado" = 'FINALIZADO' AND "atendiendo_en" IS NOT NULL AND "finalizada_en" IS NOT NULL AND "id_usuario_atiende" IS NOT NULL AND "id_usuario_finaliza" IS NOT NULL AND "id_usuario_finaliza" = "id_usuario_atiende")
    ),
    CONSTRAINT "alerta_tiempos_chk" CHECK (
      ("atendiendo_en" IS NULL OR "atendiendo_en" >= "creada_en")
      AND ("finalizada_en" IS NULL OR "atendiendo_en" IS NULL OR "finalizada_en" >= "atendiendo_en")
    )
);

CREATE TABLE "grupo" (
    "id_grupo" SERIAL NOT NULL,
    "nombre" TEXT,
    "codigo_invitacion" TEXT NOT NULL,
    "id_usuario_creador" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "grupo_pkey" PRIMARY KEY ("id_grupo")
);

CREATE TABLE "grupo_miembro" (
    "id_grupo" INTEGER NOT NULL,
    "id_usuario" INTEGER NOT NULL,
    "id_usuario_invito" INTEGER,
    "unido_en" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "grupo_miembro_pkey" PRIMARY KEY ("id_grupo", "id_usuario")
);

CREATE TABLE "grupo_dispositivo" (
    "id_grupo" INTEGER NOT NULL,
    "id_adulto" INTEGER NOT NULL,
    "id_usuario_compartio" INTEGER NOT NULL,
    "compartido_en" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "grupo_dispositivo_pkey" PRIMARY KEY ("id_grupo", "id_adulto")
);

CREATE TABLE "alarma" (
    "id_alarma" SERIAL NOT NULL,
    "id_usuario" INTEGER NOT NULL,
    "etiqueta" TEXT NOT NULL,
    "hora" TIME(0) NOT NULL,
    "categoria" "CategoriaAlarma" NOT NULL,
    "activa" BOOLEAN NOT NULL DEFAULT true,
    "notas" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "alarma_pkey" PRIMARY KEY ("id_alarma")
);

CREATE TABLE "alarma_dia" (
    "id_alarma" INTEGER NOT NULL,
    "dia_semana" INTEGER NOT NULL,
    CONSTRAINT "alarma_dia_pkey" PRIMARY KEY ("id_alarma", "dia_semana"),
    CONSTRAINT "alarma_dia_semana_chk" CHECK ("dia_semana" BETWEEN 0 AND 6)
);

CREATE TABLE "sesion" (
    "id" TEXT NOT NULL,
    "id_usuario" INTEGER NOT NULL,
    "clave_dispositivo" TEXT NOT NULL,
    "recordar" BOOLEAN NOT NULL DEFAULT false,
    "expira_en" TIMESTAMPTZ(3) NOT NULL,
    "revocada_en" TIMESTAMPTZ(3),
    "ultimo_acceso" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "sesion_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "sesion_expira_chk" CHECK ("expira_en" > "created_at")
);

CREATE TABLE "password_reset" (
    "id_usuario" INTEGER NOT NULL,
    "code" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "password_reset_pkey" PRIMARY KEY ("id_usuario"),
    CONSTRAINT "password_reset_attempts_chk" CHECK ("attempts" BETWEEN 0 AND 5)
);

CREATE TABLE "auditoria" (
    "id_auditoria" SERIAL NOT NULL,
    "id_usuario" INTEGER,
    "accion" TEXT NOT NULL,
    "entidad" TEXT NOT NULL,
    "id_entidad" TEXT NOT NULL,
    "detalle" TEXT,
    "creada_en" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "auditoria_pkey" PRIMARY KEY ("id_auditoria")
);

CREATE UNIQUE INDEX "usuario_nombre_usuario_key" ON "usuario"("nombre_usuario");
CREATE UNIQUE INDEX "usuario_email_lower_key" ON "usuario"(lower("email"));
CREATE UNIQUE INDEX "usuario_telefono_key" ON "usuario"("telefono");
CREATE UNIQUE INDEX "adulto_mayor_id_dispositivo_key" ON "adulto_mayor"("id_dispositivo");
CREATE UNIQUE INDEX "grupo_codigo_invitacion_key" ON "grupo"("codigo_invitacion");
CREATE UNIQUE INDEX "sesion_id_usuario_clave_dispositivo_key" ON "sesion"("id_usuario", "clave_dispositivo");

CREATE INDEX "adulto_mayor_id_usuario_propietario_idx" ON "adulto_mayor"("id_usuario_propietario");
CREATE INDEX "alerta_id_adulto_creada_en_idx" ON "alerta"("id_adulto", "creada_en" DESC);
CREATE INDEX "alerta_creada_en_idx" ON "alerta"("creada_en" DESC);
CREATE INDEX "alerta_id_usuario_atiende_idx" ON "alerta"("id_usuario_atiende");
CREATE INDEX "alerta_abiertas_idx" ON "alerta"("id_adulto", "creada_en" DESC) WHERE "estado" IN ('ESPERANDO', 'ATENDIENDO');
CREATE INDEX "grupo_id_usuario_creador_idx" ON "grupo"("id_usuario_creador");
CREATE INDEX "grupo_miembro_id_usuario_idx" ON "grupo_miembro"("id_usuario");
CREATE INDEX "grupo_dispositivo_id_adulto_idx" ON "grupo_dispositivo"("id_adulto");
CREATE INDEX "alarma_id_usuario_idx" ON "alarma"("id_usuario");
CREATE INDEX "sesion_id_usuario_revocada_en_idx" ON "sesion"("id_usuario", "revocada_en");
CREATE INDEX "auditoria_id_usuario_creada_en_idx" ON "auditoria"("id_usuario", "creada_en" DESC);

ALTER TABLE "adulto_mayor" ADD CONSTRAINT "adulto_mayor_id_usuario_propietario_fkey" FOREIGN KEY ("id_usuario_propietario") REFERENCES "usuario"("id_usuario") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "adulto_mayor" ADD CONSTRAINT "adulto_mayor_id_dispositivo_fkey" FOREIGN KEY ("id_dispositivo") REFERENCES "dispositivo"("id_dispositivo") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "alerta" ADD CONSTRAINT "alerta_id_adulto_fkey" FOREIGN KEY ("id_adulto") REFERENCES "adulto_mayor"("id_adulto") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "alerta" ADD CONSTRAINT "alerta_id_usuario_atiende_fkey" FOREIGN KEY ("id_usuario_atiende") REFERENCES "usuario"("id_usuario") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "alerta" ADD CONSTRAINT "alerta_id_usuario_finaliza_fkey" FOREIGN KEY ("id_usuario_finaliza") REFERENCES "usuario"("id_usuario") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "grupo" ADD CONSTRAINT "grupo_id_usuario_creador_fkey" FOREIGN KEY ("id_usuario_creador") REFERENCES "usuario"("id_usuario") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "grupo_miembro" ADD CONSTRAINT "grupo_miembro_id_grupo_fkey" FOREIGN KEY ("id_grupo") REFERENCES "grupo"("id_grupo") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "grupo_miembro" ADD CONSTRAINT "grupo_miembro_id_usuario_fkey" FOREIGN KEY ("id_usuario") REFERENCES "usuario"("id_usuario") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "grupo_miembro" ADD CONSTRAINT "grupo_miembro_id_usuario_invito_fkey" FOREIGN KEY ("id_usuario_invito") REFERENCES "usuario"("id_usuario") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "grupo_dispositivo" ADD CONSTRAINT "grupo_dispositivo_id_grupo_fkey" FOREIGN KEY ("id_grupo") REFERENCES "grupo"("id_grupo") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "grupo_dispositivo" ADD CONSTRAINT "grupo_dispositivo_id_adulto_fkey" FOREIGN KEY ("id_adulto") REFERENCES "adulto_mayor"("id_adulto") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "grupo_dispositivo" ADD CONSTRAINT "grupo_dispositivo_id_usuario_compartio_fkey" FOREIGN KEY ("id_usuario_compartio") REFERENCES "usuario"("id_usuario") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "alarma" ADD CONSTRAINT "alarma_id_usuario_fkey" FOREIGN KEY ("id_usuario") REFERENCES "usuario"("id_usuario") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "alarma_dia" ADD CONSTRAINT "alarma_dia_id_alarma_fkey" FOREIGN KEY ("id_alarma") REFERENCES "alarma"("id_alarma") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sesion" ADD CONSTRAINT "sesion_id_usuario_fkey" FOREIGN KEY ("id_usuario") REFERENCES "usuario"("id_usuario") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "password_reset" ADD CONSTRAINT "password_reset_id_usuario_fkey" FOREIGN KEY ("id_usuario") REFERENCES "usuario"("id_usuario") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "auditoria" ADD CONSTRAINT "auditoria_id_usuario_fkey" FOREIGN KEY ("id_usuario") REFERENCES "usuario"("id_usuario") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE OR REPLACE FUNCTION tatara_solo_dueno_comparte()
RETURNS trigger AS $$
DECLARE
  propietario INTEGER;
BEGIN
  SELECT "id_usuario_propietario" INTO propietario
  FROM "adulto_mayor"
  WHERE "id_adulto" = NEW."id_adulto";

  IF propietario IS NULL OR propietario <> NEW."id_usuario_compartio" THEN
    RAISE EXCEPTION 'Solo el dueno de la pulsera puede compartirla';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER grupo_dispositivo_solo_dueno
BEFORE INSERT OR UPDATE ON "grupo_dispositivo"
FOR EACH ROW EXECUTE FUNCTION tatara_solo_dueno_comparte();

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

CREATE TRIGGER alerta_transicion
BEFORE UPDATE ON "alerta"
FOR EACH ROW EXECUTE FUNCTION tatara_transicion_alerta();

CREATE OR REPLACE FUNCTION tatara_reasignar_grupos_creador()
RETURNS trigger AS $$
DECLARE
  grupo_row RECORD;
  sucesor INTEGER;
BEGIN
  FOR grupo_row IN
    SELECT "id_grupo" FROM "grupo" WHERE "id_usuario_creador" = OLD."id_usuario"
  LOOP
    SELECT "id_usuario" INTO sucesor
    FROM "grupo_miembro"
    WHERE "id_grupo" = grupo_row."id_grupo" AND "id_usuario" <> OLD."id_usuario"
    ORDER BY "unido_en" ASC
    LIMIT 1;

    IF sucesor IS NULL THEN
      DELETE FROM "grupo" WHERE "id_grupo" = grupo_row."id_grupo";
    ELSE
      UPDATE "grupo" SET "id_usuario_creador" = sucesor WHERE "id_grupo" = grupo_row."id_grupo";
    END IF;
  END LOOP;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER usuario_reasignar_grupos
BEFORE DELETE ON "usuario"
FOR EACH ROW EXECUTE FUNCTION tatara_reasignar_grupos_creador();
