import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { CareAccessService } from '../access/care-access.service';
import { JwtAuthGuard } from '../auth/jwt.guard';

describe('Búsqueda de notificaciones y grupos por nombre', () => {
  const adults = [
    { id_adulto: 1, nombre: 'María José Núñez' },
    { id_adulto: 2, nombre: 'Ángel Pérez' },
  ];
  const alerts = [
    { id_alerta: 10, id_adulto: 1, tipo: 'EMERGENCIA', creada_en: new Date('2026-12-10T15:00:00.000Z') },
    { id_alerta: 11, id_adulto: 2, tipo: 'AYUDA', creada_en: new Date('2026-12-11T15:00:00.000Z') },
    { id_alerta: 12, id_adulto: 1, tipo: 'AYUDA', creada_en: new Date('2026-12-20T15:00:00.000Z') },
  ];
  let app: INestApplication;
  let prisma: any;

  beforeEach(async () => {
    prisma = {
      adultoMayor: {
        findMany: jest.fn(({ where }) =>
          Promise.resolve(adults.filter((adult) => where.id_adulto.in.includes(adult.id_adulto))),
        ),
      },
      alerta: {
        findMany: jest.fn(({ where }) =>
          Promise.resolve(
            alerts
              .filter((alert) => where.id_adulto.in.includes(alert.id_adulto))
              .filter((alert) => !where.tipo || alert.tipo === where.tipo)
              .filter((alert) => !where.creada_en?.gte || alert.creada_en >= where.creada_en.gte)
              .filter((alert) => !where.creada_en?.lt || alert.creada_en < where.creada_en.lt)
              .sort((a, b) => b.creada_en.getTime() - a.creada_en.getTime())
              .map((alert) => ({
                ...alert,
                estado: 'ESPERANDO',
                pulso: null,
                spo2: null,
                mensaje: null,
                atendiendo_en: null,
                finalizada_en: null,
                estado_paciente: null,
                atiende: null,
                adulto: {
                  id_adulto: alert.id_adulto,
                  nombre: adults.find((adult) => adult.id_adulto === alert.id_adulto)?.nombre,
                  fecha_nacimiento: new Date('1950-01-01'),
                  afeccion: null,
                  foto_url: null,
                  dispositivo: null,
                },
              })),
          ),
        ),
      },
    };
    const access = {
      visibleAdultIds: jest.fn().mockResolvedValue([1, 2]),
    };
    const service = new NotificationsService(prisma, {} as any, access as unknown as CareAccessService, {} as any, {} as any);

    const moduleRef = await Test.createTestingModule({
      controllers: [NotificationsController],
      providers: [{ provide: NotificationsService, useValue: service }],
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

  const ids = async (path: string) =>
    (await request(app.getHttpServer()).get(path).expect(200)).body.map((row: { id_alerta: number }) => row.id_alerta);

  it('sin búsqueda conserva el listado y los filtros de fecha y tipo', async () => {
    expect(await ids('/notifications/user/3')).toEqual([12, 11, 10]);
    expect(await ids('/notifications/user/3?tipo=AYUDA')).toEqual([12, 11]);
    expect(await ids('/notifications/user/3?desde=2026-12-15T00:00:00.000Z&hasta=2026-12-21T00:00:00.000Z')).toEqual([12]);
  });

  it('filtra por nombre del adulto y lo combina con tipo y fechas', async () => {
    expect(await ids('/notifications/user/3?q=JOSE%20nunez')).toEqual([12, 10]);
    expect(await ids(`/notifications/user/3?adultoNombre=${encodeURIComponent('ángel')}&tipo=AYUDA`)).toEqual([11]);
    expect(
      await ids('/notifications/user/3?q=maria&desde=2026-12-15T00:00:00.000Z&hasta=2026-12-21T00:00:00.000Z&tipo=AYUDA'),
    ).toEqual([12]);
  });

  it('no devuelve alertas de un adulto que no coincide', async () => {
    expect(await ids('/notifications/user/3?q=nadie')).toEqual([]);
  });

  it('el calendario respeta el mismo filtro de nombre', async () => {
    const all = await request(app.getHttpServer()).get('/notifications/calendar?anio=2026&mes=12').expect(200);
    expect(all.body.dias).toEqual(['2026-12-10', '2026-12-11', '2026-12-20']);
    const filtered = await request(app.getHttpServer())
      .get(`/notifications/calendar?anio=2026&mes=12&q=${encodeURIComponent('ángel')}`)
      .expect(200);
    expect(filtered.body.dias).toEqual(['2026-12-11']);
  });

  it('rechaza una búsqueda demasiado larga', async () => {
    await request(app.getHttpServer()).get(`/notifications/user/3?q=${'a'.repeat(121)}`).expect(400);
  });
});
