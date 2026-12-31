import { BadRequestException } from '@nestjs/common';
import { SharedGroupService } from './shared-group.service';

describe('Búsqueda de grupos por nombre', () => {
  const groups = [
    {
      id_grupo: 1,
      nombre: 'Psicología A01',
      codigo_invitacion: 'aaaaaaaa',
      id_usuario_creador: 3,
      created_at: new Date('2026-12-01T00:00:00.000Z'),
      miembros: [],
      dispositivos: [],
    },
    {
      id_grupo: 2,
      nombre: 'Fam.Román',
      codigo_invitacion: 'bbbbbbbb',
      id_usuario_creador: 3,
      created_at: new Date('2026-12-02T00:00:00.000Z'),
      miembros: [],
      dispositivos: [],
    },
  ];

  const service = new SharedGroupService(
    {
      grupo: {
        findMany: jest.fn().mockResolvedValue(groups),
      },
    } as any,
    {} as any,
  );

  it('sin búsqueda devuelve los grupos del usuario con la misma forma', async () => {
    const rows = await service.getGroupByUser(3);
    expect(rows.map((row) => row.name)).toEqual(['Psicología A01', 'Fam.Román']);
    expect(rows[0]).toEqual(expect.objectContaining({ id: 1, code: 'aaaaaaaa', members: [], sharedDevices: [] }));
  });

  it('filtra por nombre ignorando mayúsculas y acentos', async () => {
    expect((await service.getGroupByUser(3, 'psicologia')).map((row) => row.id)).toEqual([1]);
    expect((await service.getGroupByUser(3, 'ROMAN')).map((row) => row.id)).toEqual([2]);
    expect(await service.getGroupByUser(3, 'nadie')).toEqual([]);
  });

  it('rechaza una búsqueda demasiado larga', async () => {
    await expect(service.getGroupByUser(3, 'a'.repeat(121))).rejects.toBeInstanceOf(BadRequestException);
  });
});
