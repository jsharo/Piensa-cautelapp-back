import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { DeviceController } from './device.controller';
import { DeviceService } from './device.service';
import { DeviceEventsService, NotificationEvent } from './device-events.service';
import { CareAccessService } from '../access/care-access.service';
import { JwtAuthGuard } from '../auth/jwt.guard';
import { SseJwtAuthGuard } from '../auth/sse-jwt.guard';

describe('Búsqueda y eliminación de dispositivos', () => {
  const rows = [
    { id_adulto: 1, id_usuario_propietario: 3, nombre: 'María José Núñez', id_dispositivo: 'CA-1' },
    { id_adulto: 2, id_usuario_propietario: 9, nombre: 'Ángel Pérez', id_dispositivo: 'CA-2' },
    { id_adulto: 3, id_usuario_propietario: 9, nombre: 'Mariana Ajena', id_dispositivo: 'CA-3' },
  ];
  let app: INestApplication;
  let prisma: any;
  let tx: any;
  let events: NotificationEvent[];

  beforeEach(async () => {
    tx = {
      adultoMayor: { delete: jest.fn(({ where }) => Promise.resolve(rows.find((r) => r.id_adulto === where.id_adulto))) },
      dispositivo: { delete: jest.fn().mockResolvedValue({}) },
      auditoria: { create: jest.fn().mockResolvedValue({}) },
    };
    prisma = {
      adultoMayor: {
        findMany: jest.fn(({ where }) =>
          Promise.resolve(
            rows.filter((r) =>
              where.id_adulto ? where.id_adulto.in.includes(r.id_adulto) : r.id_usuario_propietario === where.id_usuario_propietario,
            ),
          ),
        ),
        findUnique: jest.fn(({ where }) => Promise.resolve(rows.find((r) => r.id_adulto === where.id_adulto) ?? null)),
      },
      grupoDispositivo: { findMany: jest.fn().mockResolvedValue([{ id_adulto: 2 }]) },
      dispositivo: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn((work) => work(tx)),
    };
    const access = new CareAccessService(prisma);
    jest.spyOn(access, 'caregiverIdsForAdult').mockResolvedValue([3, 5]);
    const bus = new DeviceEventsService();
    events = [];
    bus.notification$.subscribe((event) => events.push(event));

    const moduleRef = await Test.createTestingModule({
      controllers: [DeviceController],
      providers: [
        { provide: DeviceService, useValue: new DeviceService(prisma, bus, access, {} as any, {} as any) },
        { provide: DeviceEventsService, useValue: bus },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (ctx) => {
          ctx.switchToHttp().getRequest().user = { id_usuario: 3 };
          return true;
        },
      })
      .overrideGuard(SseJwtAuthGuard)
      .useValue({ canActivate: () => false })
      .compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
  });

  afterEach(() => app.close());

  const ids = async (path: string) => (await request(app.getHttpServer()).get(path).expect(200)).body.map((d) => d.id_adulto);

  describe.each(['/device/mis-dispositivos', '/device'])('GET %s', (path) => {
    it('sin búsqueda devuelve todos los dispositivos visibles', async () => {
      expect(await ids(path)).toEqual([1, 2]);
      expect(await ids(`${path}?q=%20%20`)).toEqual([1, 2]);
    });

    it('ignora mayúsculas y acentos', async () => {
      expect(await ids(`${path}?q=JOSE%20nunez`)).toEqual([1]);
      expect(await ids(`${path}?q=${encodeURIComponent('ángel')}`)).toEqual([2]);
    });

    it('no expone adultos ajenos', async () => {
      expect(await ids(`${path}?q=mari`)).toEqual([1]);
      expect(await ids(`${path}?q=ajena`)).toEqual([]);
    });

    it('rechaza búsquedas inválidas', async () => {
      await request(app.getHttpServer()).get(`${path}?q=${'a'.repeat(121)}`).expect(400);
      await request(app.getHttpServer()).get(`${path}?q=a&q=b`).expect(400);
    });
  });

  it.each([
    ['delete', '/device/1'],
    ['post', '/device/stop-monitoring/1'],
  ] as const)('%s %s elimina adulto y dispositivo en una transacción', async (method, path) => {
    await request(app.getHttpServer())[method](path).expect(method === 'post' ? 201 : 200);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.adultoMayor.delete).toHaveBeenCalledWith({ where: { id_adulto: 1, id_usuario_propietario: 3 } });
    expect(tx.dispositivo.delete).toHaveBeenCalledWith({ where: { id_dispositivo: 'CA-1' } });
    expect(tx.auditoria.create).toHaveBeenCalled();
    expect(events.map((e) => e.userId)).toEqual([3, 5]);
  });

  it('solo el dueño puede eliminar', async () => {
    await request(app.getHttpServer()).delete('/device/2').expect(403);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each(['CA-1', '0', '1.5', '99999999999'])('rechaza el identificador inválido %s', async (id) => {
    await request(app.getHttpServer()).delete(`/device/${id}`).expect(400);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('no avisa si la transacción falla', async () => {
    tx.dispositivo.delete.mockRejectedValue(new Error('fallo'));
    app.useLogger(false);
    await request(app.getHttpServer()).delete('/device/1').expect(500);
    expect(events).toEqual([]);
  });
});
