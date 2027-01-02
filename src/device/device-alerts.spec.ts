import { Logger, ValidationPipe } from '@nestjs/common';
import { DeviceService } from './device.service';
import { DeviceEventsService, NotificationEvent } from './device-events.service';
import { Esp32ButtonAlertDto } from './dto/esp32-button-alert.dto';
import { Esp32MpuAlertDto } from './dto/esp32-mpu-alert.dto';
import { NotificationsService } from '../notifications/notifications.service';

describe('Alertas de la pulsera', () => {
  const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
  const adulto = { id_adulto: 7, nombre: 'Ana' };
  let prisma: any;
  let service: DeviceService;
  let events: NotificationEvent[];

  beforeEach(() => {
    jest.useFakeTimers();
    prisma = {
      adultoMayor: { findUnique: jest.fn().mockResolvedValue(adulto) },
      dispositivo: {
        findUnique: jest.fn().mockResolvedValue({ id_dispositivo: 'CA-1', online_status: true, last_seen: new Date() }),
        update: jest.fn().mockResolvedValue({}),
      },
      alerta: { create: jest.fn(({ data }) => Promise.resolve({ id_alerta: 1, ...data, adulto })) },
      usuario: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const access: any = {
      caregiverIdsForAdult: jest.fn().mockResolvedValue([3]),
      alertAudienceForAdult: jest.fn().mockResolvedValue({ ownerId: 3, userIds: [3] }),
    };
    const bus = new DeviceEventsService();
    events = [];
    bus.notification$.subscribe((event) => events.push(event));
    const notifications = new NotificationsService(prisma, {} as any, access, bus, {
      modesForUsers: jest.fn().mockResolvedValue(new Map([[3, 'fullscreen']])),
    } as any);
    service = new DeviceService(prisma, bus, access, notifications, {} as any);
  });

  afterEach(() => jest.useRealTimers());

  const base = { deviceId: 'CA-1', sensor_type: 'X', alert_type: 'Y', timestamp: '2026-12-30T00:00:00Z' };
  const send = {
    EMERGENCIA: async (bpm: number) =>
      service.handleEsp32MpuAlert(await pipe.transform({ ...base, bpm }, { type: 'body', metatype: Esp32MpuAlertDto })),
    AYUDA: async (bpm: number) =>
      service.handleEsp32ButtonAlert(
        await pipe.transform({ ...base, bpm, message: 'ayuda' }, { type: 'body', metatype: Esp32ButtonAlertDto }),
      ),
  };

  describe.each(['EMERGENCIA', 'AYUDA'] as const)('%s', (tipo) => {
    it.each([0, 6, 19, 251])('guarda la alerta sin pulso cuando bpm es %d', async (bpm) => {
      await expect(send[tipo](bpm)).resolves.toMatchObject({ success: true });
      expect(prisma.alerta.create.mock.calls[0][0].data).toMatchObject({ tipo, pulso: null });
      expect(prisma.dispositivo.update.mock.calls[0][0].data).not.toHaveProperty('ultimo_pulso');
      expect(events[0]).toMatchObject({ tipo, pulso: null });
    });

    it.each([20, 72, 250])('conserva el pulso válido %d', async (bpm) => {
      await send[tipo](bpm);
      expect(prisma.alerta.create.mock.calls[0][0].data).toMatchObject({ tipo, pulso: bpm });
      expect(prisma.dispositivo.update.mock.calls[0][0].data).toMatchObject({ ultimo_pulso: bpm });
      expect(events[0]).toMatchObject({ tipo, pulso: bpm });
    });
  });

  it('en mpu-alert no despacha la emergencia si el deviceId no tiene cobertura fullscreen', async () => {
    const errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const sendMulticastNotification = jest.fn();
    prisma.usuario.findMany.mockResolvedValue([
      { id_usuario: 3, fcm_token: 'owner-token' },
      { id_usuario: 8, fcm_token: 'member-token' },
    ]);
    prisma.alerta.create.mockImplementation(({ data }: any) => Promise.resolve({
      id_alerta: 11,
      ...data,
      adulto: { ...adulto, dispositivo: { id_dispositivo: 'CA-1' } },
    }));
    const access: any = {
      caregiverIdsForAdult: jest.fn().mockResolvedValue([3, 8]),
      alertAudienceForAdult: jest.fn().mockResolvedValue({ ownerId: 3, userIds: [3, 8] }),
    };
    const bus = new DeviceEventsService();
    const notifications = new NotificationsService(prisma, { sendMulticastNotification } as any, access, bus, {
      modesForUsers: jest.fn().mockResolvedValue(new Map([
        [3, 'notification'],
        [8, 'notification'],
      ])),
    } as any);
    const uncovered = new DeviceService(prisma, bus, access, notifications, {} as any);

    await expect(
      uncovered.handleEsp32MpuAlert(await pipe.transform({ ...base, bpm: 80 }, { type: 'body', metatype: Esp32MpuAlertDto })),
    ).resolves.toMatchObject({ success: true, deviceId: 'CA-1' });

    expect(sendMulticastNotification).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledWith(
      'Fallo de cobertura fullscreen deviceId=CA-1 alertId=11 destinatarios=3,8',
    );
    errorSpy.mockRestore();
  });
});
