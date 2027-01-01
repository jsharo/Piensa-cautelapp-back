import { ForbiddenException, INestApplication, NotFoundException, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { CareAccessService } from '../access/care-access.service';
import { JwtAuthGuard } from '../auth/jwt.guard';
import { AlertPreferenceController } from './alert-preference.controller';
import { AlertPreferenceService } from './alert-preference.service';
import { defaultAlertMode } from './alert-mode';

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

  function prismaMock(adult: typeof ownerAdult | null, stored?: { alert_mode: string; created_at: Date; updated_at: Date } | null) {
    return {
      adultoMayor: {
        findUnique: jest.fn().mockResolvedValue(adult),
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

  it('usa fullscreen por defecto para el dueño y notification para el miembro', async () => {
    expect(defaultAlertMode(1, 1)).toBe('fullscreen');
    expect(defaultAlertMode(8, 1)).toBe('notification');

    const ownerPrisma = prismaMock(ownerAdult);
    const ownerService = new AlertPreferenceService(ownerPrisma as any, new CareAccessService(ownerPrisma as any));
    await expect(ownerService.getPreference(1, 'CA-1')).resolves.toMatchObject({
      userId: 1,
      deviceId: 'CA-1',
      alertMode: 'fullscreen',
      createdAt: null,
    });

    const memberPrisma = prismaMock(memberAdult);
    const memberService = new AlertPreferenceService(memberPrisma as any, new CareAccessService(memberPrisma as any));
    await expect(memberService.getPreference(8, 'CA-1')).resolves.toMatchObject({
      userId: 8,
      deviceId: 'CA-1',
      alertMode: 'notification',
    });
  });

  it('devuelve la preferencia guardada sin cambiar la de otros usuarios', async () => {
    const stored = {
      alert_mode: 'NOTIFICATION',
      created_at: new Date('2027-01-01T10:00:00.000Z'),
      updated_at: new Date('2027-01-01T11:00:00.000Z'),
    };
    const prisma = prismaMock(ownerAdult, stored);
    const service = new AlertPreferenceService(prisma as any, new CareAccessService(prisma as any));
    await expect(service.getPreference(1, 'CA-1')).resolves.toMatchObject({
      alertMode: 'notification',
      createdAt: stored.created_at,
    });
  });

  it('niega el acceso si el usuario no es dueño ni miembro', async () => {
    const prisma = prismaMock({
      ...ownerAdult,
      compartidos: [{ grupo: { miembros: [] } }],
    });
    const service = new AlertPreferenceService(prisma as any, new CareAccessService(prisma as any));
    await expect(service.getPreference(99, 'CA-1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.updatePreference(99, 'CA-1', 'fullscreen')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('responde 404 si el dispositivo no tiene adulto vinculado', async () => {
    const prisma = prismaMock(null);
    const service = new AlertPreferenceService(prisma as any, new CareAccessService(prisma as any));
    await expect(service.getPreference(1, 'CA-9')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('guarda la preferencia personal y resuelve modos mixtos del mismo dispositivo', async () => {
    const prisma = prismaMock(memberAdult);
    prisma.preferenciaAlertaDispositivo.findMany.mockResolvedValue([
      { id_usuario: 1, alert_mode: 'NOTIFICATION' },
      { id_usuario: 8, alert_mode: 'FULLSCREEN' },
    ]);
    const service = new AlertPreferenceService(prisma as any, new CareAccessService(prisma as any));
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
    expect(modes.get(1)).toBe('notification');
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
