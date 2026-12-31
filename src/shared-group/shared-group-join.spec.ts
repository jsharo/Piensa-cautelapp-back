import { ValidationPipe } from '@nestjs/common';
import { RolGrupo } from '@prisma/client';
import { JoinGroupDto } from './dto/shared-group.dto';
import { SharedGroupService } from './shared-group.service';

describe('Unión a grupo por código', () => {
  const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });

  it('acepta el código con espacios y mayúsculas', async () => {
    const dto = await pipe.transform(
      { userId: '8', code: ' AB12 CD34 ' },
      { type: 'body', metatype: JoinGroupDto },
    );
    expect(dto).toEqual({ userId: 8, code: 'ab12cd34' });
  });

  it('permite unirse solo con el código, sin userId en el cuerpo', async () => {
    const dto = await pipe.transform({ code: 'AB12CD34' }, { type: 'body', metatype: JoinGroupDto });
    expect(dto).toEqual({ code: 'ab12cd34' });
  });

  it('agrega al usuario autenticado como MIEMBRO y no falla si ya pertenece', async () => {
    const group = {
      id_grupo: 4,
      nombre: 'Familia',
      codigo_invitacion: 'ab12cd34',
      id_usuario_creador: 3,
      created_at: new Date('2026-12-01T00:00:00.000Z'),
      miembros: [{ id_grupo: 4, id_usuario: 3, id_usuario_invito: null, rol: RolGrupo.ADMINISTRADOR, unido_en: new Date(), usuario: { id_usuario: 3, nombre: 'Ana', nombre_usuario: 'ana', email: 'a@b.c', foto_url: null, especialidad: null } }],
      dispositivos: [],
    };
    const prisma: any = {
      grupo: {
        findUnique: jest.fn()
          .mockResolvedValueOnce({ ...group, miembros: [{ id_usuario: 3 }] })
          .mockResolvedValue(group),
      },
      usuario: { findUnique: jest.fn().mockResolvedValue({ id_usuario: 8 }) },
      grupoMiembro: { create: jest.fn().mockResolvedValue({}) },
    };
    const service = new SharedGroupService(prisma, {} as any);

    const joined = await service.joinGroupByCode(8, 'AB12 CD34');
    expect(prisma.grupo.findUnique.mock.calls[0][0].where).toEqual({ codigo_invitacion: 'ab12cd34' });
    expect(prisma.grupoMiembro.create).toHaveBeenCalledWith({
      data: { id_grupo: 4, id_usuario: 8, id_usuario_invito: 3, rol: RolGrupo.MIEMBRO },
    });
    expect(joined?.role).toBe(RolGrupo.MIEMBRO);

    prisma.grupo.findUnique.mockReset();
    prisma.grupo.findUnique
      .mockResolvedValueOnce({ ...group, miembros: [{ id_usuario: 8 }] })
      .mockResolvedValue({
        ...group,
        miembros: [
          ...group.miembros,
          { id_grupo: 4, id_usuario: 8, id_usuario_invito: 3, rol: RolGrupo.MIEMBRO, unido_en: new Date(), usuario: { id_usuario: 8, nombre: 'Luis', nombre_usuario: 'luis', email: 'l@b.c', foto_url: null, especialidad: null } },
        ],
      });
    prisma.grupoMiembro.create.mockClear();
    const again = await service.joinGroupByCode(8, 'ab12cd34');
    expect(prisma.grupoMiembro.create).not.toHaveBeenCalled();
    expect(again?.members.some((member) => member.user_id === 8 && member.role === RolGrupo.MIEMBRO)).toBe(true);
  });
});
