import { BadRequestException } from '@nestjs/common';
import { NotificationsService } from './notifications.service';

describe('Alertas de ayuda y emergencia', () => {
  const adult = {
    id_adulto: 1,
    nombre: 'Ana',
    fecha_nacimiento: new Date('1950-01-01'),
    afeccion: null,
    foto_url: null,
    dispositivo: null,
  };

  function row(id: number, tipo: 'AYUDA' | 'EMERGENCIA', estado: string) {
    return {
      id_alerta: id,
      id_adulto: 1,
      tipo,
      estado,
      creada_en: new Date('2026-12-31T15:00:00.000Z'),
      pulso: null,
      spo2: null,
      mensaje: null,
      atendiendo_en: null,
      finalizada_en: null,
      estado_paciente: null,
      id_usuario_atiende: null,
      atiende: null,
      adulto: adult,
    };
  }

  it('lista las alertas de ayuda sin filtrar por estado de atención', async () => {
    const prisma: any = {
      alerta: {
        findMany: jest.fn().mockResolvedValue([
          row(1, 'AYUDA', 'ESPERANDO'),
          row(2, 'AYUDA', 'ATENDIENDO'),
          row(3, 'AYUDA', 'FINALIZADO'),
        ]),
      },
    };
    const service = new NotificationsService(
      prisma,
      {} as any,
      { visibleAdultIds: jest.fn().mockResolvedValue([1]) } as any,
      {} as any,
    );

    const rows = await service.findByUser(3, { tipo: 'AYUDA' });
    expect(prisma.alerta.findMany.mock.calls[0][0].where).toEqual({ id_adulto: { in: [1] }, tipo: 'AYUDA' });
    expect(rows.map((item) => item.estado)).toEqual(['ESPERANDO', 'ATENDIENDO', 'FINALIZADO']);
  });

  it('no aplica atender ni finalizar a una alerta de ayuda', async () => {
    const prisma: any = {
      alerta: {
        findUnique: jest.fn().mockResolvedValue(row(4, 'AYUDA', 'ESPERANDO')),
        updateMany: jest.fn(),
      },
    };
    const service = new NotificationsService(
      prisma,
      {} as any,
      { assertCanViewAdult: jest.fn().mockResolvedValue(undefined) } as any,
      {} as any,
    );

    await expect(service.attend(3, 4)).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.finalize(3, 4)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.alerta.updateMany).not.toHaveBeenCalled();
  });

  it('avisa cuando otro cuidador ya va a atender la emergencia', async () => {
    const prisma: any = {
      alerta: {
        findUnique: jest.fn().mockResolvedValue(row(5, 'EMERGENCIA', 'ATENDIENDO')),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
    };
    const service = new NotificationsService(
      prisma,
      {} as any,
      { assertCanViewAdult: jest.fn().mockResolvedValue(undefined) } as any,
      {} as any,
    );

    await expect(service.attend(3, 5)).rejects.toThrow('Un cuidador ya está yendo a atender esta emergencia');
  });
});
