import { BadRequestException, INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { DeviceEventsService, NotificationEvent } from '../device/device-events.service';
import { JwtAuthGuard } from '../auth/jwt.guard';
import { AlertMode, defaultAlertMode } from '../alert-preference/alert-mode';

function defaultPreferences() {
  return {
    modesForUsers: jest.fn(async (_deviceId: string, userIds: number[], ownerId: number | null) => {
      const modes = new Map<number, AlertMode>();
      for (const userId of userIds) {
        modes.set(userId, defaultAlertMode(userId, ownerId));
      }
      return modes;
    }),
  };
}

describe('Alertas de ayuda y emergencia', () => {
  const adult = {
    id_adulto: 1,
    nombre: 'Ana',
    fecha_nacimiento: new Date('1950-01-01'),
    afeccion: null,
    foto_url: null,
    dispositivo: null,
  };
  const attender = { id_usuario: 3, nombre: 'Luis', nombre_usuario: 'luis', especialidad: null };

  function row(id: number, tipo: 'AYUDA' | 'EMERGENCIA', estado: string, extra: Record<string, unknown> = {}) {
    return {
      id_alerta: id,
      id_adulto: 1,
      tipo,
      estado,
      creada_en: new Date('2026-12-31T15:00:00.000Z'),
      pulso: null,
      spo2: null,
      mensaje: null,
      atendiendo_en: estado === 'ESPERANDO' ? null : new Date('2026-12-31T15:05:00.000Z'),
      finalizada_en: estado === 'FINALIZADO' ? new Date('2026-12-31T15:10:00.000Z') : null,
      estado_paciente: null,
      id_usuario_atiende: estado === 'ESPERANDO' ? null : 3,
      atiende: estado === 'ESPERANDO' ? null : attender,
      adulto: adult,
      ...extra,
    };
  }

  it('lista las alertas de ayuda del dueño y de los miembros sin filtrar por estado', async () => {
    const prisma: any = {
      alerta: {
        findMany: jest.fn().mockResolvedValue([
          row(1, 'AYUDA', 'ESPERANDO'),
          row(2, 'AYUDA', 'ATENDIENDO'),
          row(3, 'AYUDA', 'FINALIZADO'),
        ]),
      },
    };
    const visibleAdultIds = jest.fn().mockResolvedValue([1]);
    const service = new NotificationsService(
      prisma,
      {} as any,
      { visibleAdultIds } as any,
      {} as any,
      defaultPreferences() as any,
    );

    const rows = await service.findByUser(8, { tipo: 'AYUDA' });
    expect(visibleAdultIds).toHaveBeenCalledWith(8);
    expect(prisma.alerta.findMany.mock.calls[0][0].where).toEqual({ id_adulto: { in: [1] }, tipo: 'AYUDA' });
    expect(rows.map((item) => item.estado)).toEqual(['ESPERANDO', 'ATENDIENDO', 'FINALIZADO']);
  });

  it('permite atender una alerta de ayuda y avisa a dueño y miembros con nombre y usuario', async () => {
    const events: NotificationEvent[] = [];
    const bus = new DeviceEventsService();
    bus.notification$.subscribe((event) => events.push(event));
    const prisma: any = {
      alerta: {
        findUnique: jest
          .fn()
          .mockResolvedValueOnce(row(4, 'AYUDA', 'ESPERANDO'))
          .mockResolvedValueOnce(row(4, 'AYUDA', 'ATENDIENDO')),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      usuario: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = new NotificationsService(
      prisma,
      {} as any,
      {
        assertCanViewAdult: jest.fn().mockResolvedValue(undefined),
        alertAudienceForAdult: jest.fn().mockResolvedValue({ ownerId: 1, userIds: [1, 8] }),
      } as any,
      bus,
      defaultPreferences() as any,
    );

    const result = await service.attend(3, 4);
    expect(result.estado).toBe('ATENDIENDO');
    expect(result.atendido_por).toMatchObject({ nombre: 'Luis', usuario: 'luis' });
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({
      userId: 1,
      tipo: 'ALERT_UPDATED',
      estado: 'ATENDIENDO',
      atendido_por_nombre: 'Luis',
      atendido_por_usuario: 'luis',
    });
    expect(events[1].userId).toBe(8);
    expect(events[0].mensaje).toBe('Luis está atendiendo esta solicitud de ayuda');
    expect(events[1].mensaje).toBe('Luis está atendiendo esta solicitud de ayuda');
  });

  it('no deja finalizar una alerta de ayuda', async () => {
    const prisma: any = {
      alerta: {
        findUnique: jest.fn().mockResolvedValue(row(4, 'AYUDA', 'ATENDIENDO')),
        updateMany: jest.fn(),
      },
    };
    const service = new NotificationsService(
      prisma,
      {} as any,
      { assertCanViewAdult: jest.fn().mockResolvedValue(undefined) } as any,
      {} as any,
      defaultPreferences() as any,
    );

    await expect(service.finalize(3, 4, 'Estable')).rejects.toBeInstanceOf(BadRequestException);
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
      defaultPreferences() as any,
    );

    await expect(service.attend(3, 5)).rejects.toThrow('Un cuidador ya está yendo a atender esta emergencia');
  });

  it('marca la pantalla completa de emergencia solo para el dueño', async () => {
    const events: NotificationEvent[] = [];
    const bus = new DeviceEventsService();
    bus.notification$.subscribe((event) => events.push(event));
    const prisma: any = {
      alerta: {
        create: jest.fn().mockResolvedValue(row(9, 'EMERGENCIA', 'ESPERANDO', { pulso: 80 })),
      },
      usuario: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = new NotificationsService(
      prisma,
      {} as any,
      { alertAudienceForAdult: jest.fn().mockResolvedValue({ ownerId: 1, userIds: [1, 8] }) } as any,
      bus,
      defaultPreferences() as any,
    );

    await service.createDeviceAlert({ adultId: 1, tipo: 'EMERGENCIA' as any, mensaje: 'Ana se ha caído.', pulso: 80 });
    expect(events).toEqual([
      expect.objectContaining({ userId: 1, tipo: 'EMERGENCIA', pantalla_completa: true, id_usuario_dueno: 1 }),
      expect.objectContaining({ userId: 8, tipo: 'EMERGENCIA', pantalla_completa: false, id_usuario_dueno: 1 }),
    ]);
  });

  it('marca pantalla completa según la preferencia personal en un dispositivo compartido', async () => {
    const events: NotificationEvent[] = [];
    const bus = new DeviceEventsService();
    bus.notification$.subscribe((event) => events.push(event));
    const prisma: any = {
      alerta: {
        create: jest.fn().mockResolvedValue(row(9, 'EMERGENCIA', 'ESPERANDO', {
          pulso: 80,
          adulto: { ...adult, dispositivo: { id_dispositivo: 'CA-1' } },
        })),
      },
      usuario: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = new NotificationsService(
      prisma,
      {} as any,
      { alertAudienceForAdult: jest.fn().mockResolvedValue({ ownerId: 1, userIds: [1, 8] }) } as any,
      bus,
      {
        modesForUsers: jest.fn().mockResolvedValue(new Map<number, AlertMode>([
          [1, 'notification'],
          [8, 'fullscreen'],
        ])),
      } as any,
    );

    await service.createDeviceAlert({ adultId: 1, tipo: 'EMERGENCIA' as any, mensaje: 'Ana se ha caído.', pulso: 80 });
    expect(events).toEqual([
      expect.objectContaining({ userId: 1, tipo: 'EMERGENCIA', pantalla_completa: false }),
      expect.objectContaining({ userId: 8, tipo: 'EMERGENCIA', pantalla_completa: true }),
    ]);
  });

  it('exige el informe al finalizar y lo publica a todos los vinculados', async () => {
    const events: NotificationEvent[] = [];
    const bus = new DeviceEventsService();
    bus.notification$.subscribe((event) => events.push(event));
    const prisma: any = {
      alerta: {
        findUnique: jest
          .fn()
          .mockResolvedValueOnce(row(6, 'EMERGENCIA', 'ATENDIENDO'))
          .mockResolvedValueOnce(row(6, 'EMERGENCIA', 'FINALIZADO', { estado_paciente: 'Estable y consciente' })),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      usuario: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = new NotificationsService(
      prisma,
      {} as any,
      {
        assertCanViewAdult: jest.fn().mockResolvedValue(undefined),
        alertAudienceForAdult: jest.fn().mockResolvedValue({ ownerId: 1, userIds: [1, 8] }),
      } as any,
      bus,
      defaultPreferences() as any,
    );

    await expect(service.finalize(3, 6, '   ')).rejects.toThrow('El informe del estado del paciente es obligatorio');
    const result = await service.finalize(3, 6, 'Estable y consciente');
    expect(prisma.alerta.updateMany.mock.calls[0][0].data.estado_paciente).toBe('Estable y consciente');
    expect(result.estado_paciente).toBe('Estable y consciente');
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({
      tipo: 'ALERT_UPDATED',
      estado: 'FINALIZADO',
      estado_paciente: 'Estable y consciente',
    });
  });
});

describe('Cierre de emergencia', () => {
  let app: INestApplication;

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [NotificationsController],
      providers: [{ provide: NotificationsService, useValue: { finalize: jest.fn() } }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (ctx) => {
          ctx.switchToHttp().getRequest().user = { id_usuario: 3 };
          return true;
        },
      })
      .compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
  });

  afterEach(() => app.close());

  it('rechaza el cierre sin informe', async () => {
    await request(app.getHttpServer()).patch('/notifications/6/finalize').send({}).expect(400);
    await request(app.getHttpServer()).patch('/notifications/6/finalize').send({ estado_paciente: '   ' }).expect(400);
  });
});
