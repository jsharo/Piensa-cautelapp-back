import { ValidationPipe } from '@nestjs/common';
import { DeviceService } from './device.service';
import { DeviceEventsService, NotificationEvent } from './device-events.service';
import { Esp32MaxDataDto } from './dto/esp32-max-data.dto';
import { CareAccessService } from '../access/care-access.service';

describe('Pulso periódico y listado de dispositivos', () => {
  const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
  let prisma: any;
  let service: DeviceService;
  let events: NotificationEvent[];

  beforeEach(() => {
    jest.useFakeTimers();
    prisma = {
      adultoMayor: { findMany: jest.fn() },
      grupoDispositivo: { findMany: jest.fn().mockResolvedValue([]) },
      dispositivo: {
        findUnique: jest.fn().mockResolvedValue({
          id_dispositivo: 'CA-1',
          online_status: true,
          last_seen: new Date(),
          adulto: { id_adulto: 7, nombre: 'Ana' },
        }),
        update: jest.fn().mockResolvedValue({}),
      },
    };
    const access = new CareAccessService(prisma);
    jest.spyOn(access, 'caregiverIdsForAdult').mockResolvedValue([3]);
    const bus = new DeviceEventsService();
    events = [];
    bus.notification$.subscribe((event) => events.push(event));
    service = new DeviceService(prisma, bus, access, { notifyDevicePresence: jest.fn() } as any, {} as any);
  });

  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  const send = async (max_bpm: number, max_avg_bpm: number) =>
    service.handleEsp32MaxData(
      await pipe.transform(
        { deviceId: 'CA-1', sensor_type: 'MAX30102', max_ir_value: 0, max_bpm, max_avg_bpm, max_connected: true },
        { type: 'body', metatype: Esp32MaxDataDto },
      ),
    );
  const saved = () => prisma.dispositivo.update.mock.calls[0][0].data;

  it.each([0, 6, 19, 251, 600])('mantiene la pulsera en línea sin pulso válido (%d)', async (bpm) => {
    await expect(send(bpm, bpm)).resolves.toEqual({ success: true, deviceId: 'CA-1', bpm: null, avgBpm: null });
    expect(saved()).toEqual({ online_status: true, last_seen: expect.any(Date) });
    expect(events[0]).toMatchObject({ tipo: 'BPM_UPDATE', pulso: null });
  });

  it.each([20, 72, 250])('guarda el pulso válido %d', async (bpm) => {
    await expect(send(bpm, bpm)).resolves.toMatchObject({ bpm, avgBpm: bpm });
    expect(saved()).toMatchObject({ online_status: true, ultimo_pulso: bpm });
    expect(events[0]).toMatchObject({ pulso: bpm });
  });

  it('prefiere el promedio y usa la lectura actual redondeada mientras arranca', async () => {
    await send(90.4, 80);
    expect(saved()).toMatchObject({ ultimo_pulso: 80 });
    prisma.dispositivo.update.mockClear();
    await send(72.6, 18);
    expect(saved()).toMatchObject({ ultimo_pulso: 73 });
    expect(events[1]).toMatchObject({ pulso: 73 });
  });

  it('lista los dispositivos vinculados aunque estén desconectados y sin pulso', async () => {
    const dispositivo = { id_dispositivo: 'CA-1', online_status: false, ultimo_pulso: null };
    prisma.adultoMayor.findMany
      .mockResolvedValueOnce([{ id_adulto: 7 }])
      .mockResolvedValueOnce([{ id_adulto: 7, id_usuario_propietario: 3, nombre: 'Ana', dispositivo }]);

    const list = await service.obtenerDispositivosDeUsuario(3);

    expect(list).toEqual([expect.objectContaining({ id_adulto: 7, dispositivo, es_propietario: true })]);
    expect(prisma.adultoMayor.findMany.mock.calls[0][0].where).toEqual({ id_usuario_propietario: 3 });
    expect(prisma.adultoMayor.findMany.mock.calls[1][0].where).toEqual({ id_adulto: { in: [7] } });
  });
});
