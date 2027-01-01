-- Preferencia personal de alerta por usuario y dispositivo.
-- Sin fila, el dueño recibe fullscreen y el miembro del grupo notification.

CREATE TYPE "ModoAlerta" AS ENUM ('FULLSCREEN', 'NOTIFICATION');

CREATE TABLE "preferencia_alerta_dispositivo" (
    "id_usuario" INTEGER NOT NULL,
    "id_dispositivo" TEXT NOT NULL,
    "alert_mode" "ModoAlerta" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "preferencia_alerta_dispositivo_pkey" PRIMARY KEY ("id_usuario", "id_dispositivo")
);

CREATE INDEX "preferencia_alerta_dispositivo_id_dispositivo_idx"
  ON "preferencia_alerta_dispositivo"("id_dispositivo");

ALTER TABLE "preferencia_alerta_dispositivo"
  ADD CONSTRAINT "preferencia_alerta_dispositivo_id_usuario_fkey"
  FOREIGN KEY ("id_usuario") REFERENCES "usuario"("id_usuario")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "preferencia_alerta_dispositivo"
  ADD CONSTRAINT "preferencia_alerta_dispositivo_id_dispositivo_fkey"
  FOREIGN KEY ("id_dispositivo") REFERENCES "dispositivo"("id_dispositivo")
  ON DELETE CASCADE ON UPDATE CASCADE;
