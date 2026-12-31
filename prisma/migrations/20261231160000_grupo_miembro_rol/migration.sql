-- El rol vive en la membresía: quien crea el grupo es ADMINISTRADOR
-- y quien se une por código queda como MIEMBRO.

CREATE TYPE "RolGrupo" AS ENUM ('ADMINISTRADOR', 'MIEMBRO');

ALTER TABLE "grupo_miembro"
  ADD COLUMN "rol" "RolGrupo" NOT NULL DEFAULT 'MIEMBRO';

INSERT INTO "grupo_miembro" ("id_grupo", "id_usuario", "id_usuario_invito", "rol")
SELECT g."id_grupo", g."id_usuario_creador", NULL, 'ADMINISTRADOR'
FROM "grupo" g
WHERE NOT EXISTS (
  SELECT 1
  FROM "grupo_miembro" m
  WHERE m."id_grupo" = g."id_grupo"
    AND m."id_usuario" = g."id_usuario_creador"
);

UPDATE "grupo_miembro" AS m
SET "rol" = 'ADMINISTRADOR'
FROM "grupo" AS g
WHERE g."id_grupo" = m."id_grupo"
  AND g."id_usuario_creador" = m."id_usuario";

CREATE INDEX "grupo_miembro_id_grupo_rol_idx"
  ON "grupo_miembro"("id_grupo", "rol");

CREATE UNIQUE INDEX "grupo_miembro_un_administrador_idx"
  ON "grupo_miembro"("id_grupo")
  WHERE "rol" = 'ADMINISTRADOR';
