import { Usuario } from '@prisma/client';

type PublicUserFields = Pick<
  Usuario,
  'id_usuario' | 'nombre' | 'nombre_usuario' | 'email' | 'telefono' | 'especialidad' | 'foto_url' | 'created_at' | 'updated_at'
>;

/** Perfil público común a /auth y /user. `imagen` es el alias que leen algunas pantallas de la app. */
export function toPublicUser(user: PublicUserFields): PublicUserFields & { imagen: string | null } {
  const foto_url = user.foto_url?.trim() || null;
  return {
    id_usuario: user.id_usuario,
    nombre: user.nombre,
    nombre_usuario: user.nombre_usuario,
    email: user.email,
    telefono: user.telefono,
    especialidad: user.especialidad,
    foto_url,
    imagen: foto_url,
    created_at: user.created_at,
    updated_at: user.updated_at,
  };
}
