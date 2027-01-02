import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  INestApplication,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { CareAccessService } from '../access/care-access.service';
import { JwtAuthGuard } from '../auth/jwt.guard';
import { AlertPreferenceController } from './alert-preference.controller';
import { AlertPreferenceService } from './alert-preference.service';
import { defaultAlertMode, effectiveAlertMode } from './alert-mode';

describe('Preferencia de alerta por usuario y dispositivo', () => {
  const ownerAdult = {
    id_adulto: 1,
    id_usuario_propietario: 1,
    id_dispositivo: 'CA-1',
    compartidos: [{ grupo: { miembros: [] } }],
  };
  const memberAdult = {
    ...ownerAdult,
    compartidos: [{ grupo: { miembros: [{ id_usuario: 8 }] } }],
  };
  const ownerSecondAdult = {
    id_adulto: 2,
    id_usuario_propietario: 1,
    id_dispositivo: 'CA-2',
    compartidos: [{ grupo: { miembros: [] } }],
  };
  const groupSecondAdult = {
    id_adulto: 3,
    id_usuario_propietario: 2,
    id_dispositivo: 'CA-3',
    compartidos: [{ grupo: { miembros: [{ id_usuario: 8 }, { id_usuario: 2 }] } }],
  };

  function prismaMock(
    adults: Array<typeof ownerAdult>,
    stored?: { alert_mode: string; created_at: Date; updated_at: Date } | null,
  ) {
    const findAdult = ({ where }: { where: { id_dispositivo?: string; id_adulto?: number } }) => {
      const adult = adults.find((item) =>
        where.id_dispositivo ? item.id_dispositivo === where.id_dispositivo : item.id_adulto === where.id_adulto,
      );
      return Promise.resolve(adult ?? null);
    };
    return {
      adultoMayor: {
        findUnique: jest.fn().mockImplementation(findAdult),
      },
      preferenciaAlertaDispositivo: {
        findUnique: jest.fn().mockResolvedValue(stored ?? null),
        findMany: jest.fn().mockResolvedValue([]),
        upsert: jest.fn().mockImplementation(({ create, update }) => Promise.resolve({
          id_usuario: create.id_usuario,
          id_dispositivo: create.id_dispositivo,
          alert_mode: update.alert_mode || create.alert_mode,
          created_at: new Date('2027-01-01T12:00:00.000Z'),
          updated_at: new Date('2027-01-01T12:00:00.000Z'),
        })),
      },
    };
  }

  function serviceFor(prisma: ReturnType<typeof prismaMock>) {
    return new AlertPreferenceService(prisma as any, new CareAccessService(prisma as any));
  }

  it('usa fullscreen por defecto para el dueño y notification para el miembro', async () => {
    expect(defaultAlertMode(1, 1)).toBe('fullscreen');
    expect(defaultAlertMode(8, 1)).toBe('notification');
    expect(effectiveAlertMode(1, 1, 'notification')).toBe('fullscreen');

    const ownerPrisma = prismaMock([ownerAdult]);
    await expect(serviceFor(ownerPrisma).getPreference(1, 'CA-1')).resolves.toMatchObject({
      userId: 1,
      deviceId: 'CA-1',
      alertMode: 'fullscreen',
      createdAt: null,
    });

    const memberPrisma = prismaMock([memberAdult]);
    await expect(serviceFor(memberPrisma).getPreference(8, 'CA-1')).resolves.toMatchObject({
      userId: 8,
      deviceId: 'CA-1',
      alertMode: 'notification',
    });
  });

  it('trata como fullscreen al dueño aunque tuviera notification guardado', async () => {
    const stored = {
      alert_mode: 'NOTIFICATION',
      created_at: new Date('2027-01-01T10:00:00.000Z'),
      updated_at: new Date('2027-01-01T11:00:00.000Z'),
    };
    const prisma = prismaMock([ownerAdult], stored);
    await expect(serviceFor(prisma).getPreference(1, 'CA-1')).resolves.toMatchObject({
      alertMode: 'fullscreen',
      createdAt: stored.created_at,
    });
  });

  it('impide que el dueño cambie a notification en todos sus dispositivos', async () => {
    const prisma = prismaMock([ownerAdult, ownerSecondAdult]);
    const service = serviceFor(prisma);
    await expect(service.updatePreference(1, 'CA-1', 'notification')).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.updatePreference(1, 'CA-2', 'notification')).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.getPreference(1, 'CA-1')).resolves.toMatchObject({ deviceId: 'CA-1', alertMode: 'fullscreen' });
    await expect(service.getPreference(1, 'CA-2')).resolves.toMatchObject({ deviceId: 'CA-2', alertMode: 'fullscreen' });
    expect(prisma.preferenciaAlertaDispositivo.upsert).not.toHaveBeenCalled();
  });

  it('valida la cobertura por deviceId cuando el grupo comparte varios dispositivos', async () => {
    const prisma = prismaMock([memberAdult, groupSecondAdult]);
    prisma.preferenciaAlertaDispositivo.findMany.mockImplementation(({ where }) => {
      if (where.id_dispositivo === 'CA-1') {
        return Promise.resolve([{ id_usuario: 8, alert_mode: 'FULLSCREEN' }]);
      }
      if (where.id_dispositivo === 'CA-3') {
        return Promise.resolve([{ id_usuario: 8, alert_mode: 'NOTIFICATION' }]);
      }
      return Promise.resolve([]);
    });
    const service = serviceFor(prisma);

    await expect(service.updatePreference(8, 'CA-1', 'notification')).resolves.toMatchObject({
      deviceId: 'CA-1',
      alertMode: 'notification',
    });
    expect(prisma.preferenciaAlertaDispositivo.findMany.mock.calls[0][0].where.id_dispositivo).toBe('CA-1');

    await expect(service.getPreference(8, 'CA-3')).resolves.toMatchObject({
      deviceId: 'CA-3',
      alertMode: 'notification',
    });
    await expect(service.updatePreference(8, 'CA-3', 'fullscreen')).resolves.toMatchObject({
      deviceId: 'CA-3',
      alertMode: 'fullscreen',
    });
  });

  it('bloquea al miembro que dejaría ese deviceId sin nadie en fullscreen', async () => {
    const prisma = prismaMock([memberAdult]);
    prisma.preferenciaAlertaDispositivo.findMany.mockResolvedValue([
      { id_usuario: 8, alert_mode: 'FULLSCREEN' },
    ]);
    const access = {
      assertCanAccessDevice: jest.fn().mockResolvedValue({ adultId: 1, ownerId: 1, deviceId: 'CA-1' }),
      alertAudienceForAdult: jest.fn().mockResolvedValue({ ownerId: null, userIds: [8] }),
    };
    const service = new AlertPreferenceService(prisma as any, access as any);

    await expect(service.updatePreference(8, 'CA-1', 'notification')).rejects.toBeInstanceOf(ConflictException);
    await expect(service.updatePreference(8, 'CA-1', 'notification')).rejects.toThrow(
      'Este dispositivo debe conservar al menos una persona con alerta en pantalla completa',
    );
    expect(prisma.preferenciaAlertaDispositivo.upsert).not.toHaveBeenCalled();
  });

  it('niega el acceso si el usuario no es dueño ni miembro', async () => {
    const prisma = prismaMock([{
      ...ownerAdult,
      compartidos: [{ grupo: { miembros: [] } }],
    }]);
    const service = serviceFor(prisma);
    await expect(service.getPreference(99, 'CA-1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.updatePreference(99, 'CA-1', 'fullscreen')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('responde 404 si el dispositivo no tiene adulto vinculado', async () => {
    const prisma = prismaMock([]);
    await expect(serviceFor(prisma).getPreference(1, 'CA-9')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('guarda la preferencia del miembro y resuelve modos mixtos del mismo dispositivo', async () => {
    const prisma = prismaMock([memberAdult]);
    prisma.preferenciaAlertaDispositivo.findMany.mockResolvedValue([
      { id_usuario: 1, alert_mode: 'NOTIFICATION' },
      { id_usuario: 8, alert_mode: 'FULLSCREEN' },
    ]);
    const service = serviceFor(prisma);
    await expect(service.updatePreference(8, 'CA-1', 'fullscreen')).resolves.toMatchObject({
      userId: 8,
      deviceId: 'CA-1',
      alertMode: 'fullscreen',
    });
    expect(prisma.preferenciaAlertaDispositivo.upsert.mock.calls[0][0].create).toMatchObject({
      id_usuario: 8,
      id_dispositivo: 'CA-1',
      alert_mode: 'FULLSCREEN',
    });

    const modes = await service.modesForUsers('CA-1', [1, 8, 9], 1);
    expect(modes.get(1)).toBe('fullscreen');
    expect(modes.get(8)).toBe('fullscreen');
    expect(modes.get(9)).toBe('notification');
  });
});

describe('API de preferencia de alerta', () => {
  let app: INestApplication;
  const getPreference = jest.fn();
  const updatePreference = jest.fn();

  beforeEach(async () => {
    getPreference.mockReset().mockResolvedValue({ userId: 8, deviceId: 'CA-1', alertMode: 'notification' });
    updatePreference.mockReset().mockResolvedValue({ userId: 8, deviceId: 'CA-1', alertMode: 'fullscreen' });
    const moduleRef = await Test.createTestingModule({
      controllers: [AlertPreferenceController],
      providers: [{ provide: AlertPreferenceService, useValue: { getPreference, updatePreference } }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (ctx) => {
          ctx.switchToHttp().getRequest().user = { id_usuario: 8 };
          return true;
        },
      })
      .compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
  });

  afterEach(() => app.close());

  it('obtiene y actualiza la preferencia autenticada', async () => {
    await request(app.getHttpServer()).get('/device/CA-1/alert-preference').expect(200);
    expect(getPreference).toHaveBeenCalledWith(8, 'CA-1');

    await request(app.getHttpServer())
      .patch('/device/CA-1/alert-preference')
      .send({ alertMode: 'fullscreen' })
      .expect(200);
    await request(app.getHttpServer())
      .put('/device/CA-1/alert-preference')
      .send({ alertMode: 'notification' })
      .expect(200);
    expect(updatePreference).toHaveBeenNthCalledWith(1, 8, 'CA-1', 'fullscreen');
    expect(updatePreference).toHaveBeenNthCalledWith(2, 8, 'CA-1', 'notification');
  });

  it('rechaza un alertMode inválido', async () => {
    await request(app.getHttpServer())
      .patch('/device/CA-1/alert-preference')
      .send({ alertMode: 'silent' })
      .expect(400);
    expect(updatePreference).not.toHaveBeenCalled();
  });
});
