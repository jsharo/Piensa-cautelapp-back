import { DeviceService } from './device.service';
import { DeviceConnectionEvent, DeviceEventsService, NotificationEvent } from './device-events.service';

describe('Estado de conexión de la pulsera', () => {
  let prisma: any;
  let service: DeviceService;
  let connections: DeviceConnectionEvent[];
  let notices: NotificationEvent[];
  let notifyDevicePresence: jest.Mock;

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-31T15:00:00.000Z'));
    prisma = {
      dispositivo: {
        findUnique: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        update: jest.fn().mockResolvedValue({}),
      },
      adultoMayor: {
        findUnique: jest.fn().mockResolvedValue({ id_adulto: 7, nombre: 'Ana' }),
      },
    };
    const access: any = { caregiverIdsForAdult: jest.fn().mockResolvedValue([3, 5]) };
    const bus = new DeviceEventsService();
    connections = [];
    notices = [];
    bus.deviceConnection$.subscribe((event) => connections.push(event));
    bus.notification$.subscribe((event) => notices.push(event));
    notifyDevicePresence = jest.fn().mockResolvedValue(undefined);
    service = new DeviceService(prisma, bus, access, { notifyDevicePresence } as any, {} as any);
  });

  afterEach(() => {
    service.onModuleDestroy();
    jest.useRealTimers();
  });

  const connection = {
    deviceId: 'CA-1',
    userId: '3',
    ssid: 'Casa',
    ip: '10.0.0.8',
    rssi: -40,
  };

  it('avisa a los cuidadores solo cuando la pulsera pasa de desconectada a conectada', async () => {
    prisma.dispositivo.findUnique.mockResolvedValue({
      id_dispositivo: 'CA-1',
      online_status: false,
      last_seen: new Date('2026-12-31T14:00:00.000Z'),
    });
    await service.handleEsp32Connection(connection);
    expect(connections.map((event) => event.userId).sort()).toEqual([3, 5]);
    expect(notifyDevicePresence).toHaveBeenCalledTimes(1);
    expect(notifyDevicePresence).toHaveBeenCalledWith(7, 'Ana', 'CA-1', true);

    connections.length = 0;
    notifyDevicePresence.mockClear();
    prisma.dispositivo.findUnique.mockResolvedValue({
      id_dispositivo: 'CA-1',
      online_status: true,
      last_seen: new Date(),
    });
    await service.handleEsp32Connection(connection);
    expect(connections).toEqual([expect.objectContaining({ userId: 3, status: 'connected', ssid: 'Casa' })]);
    expect(notifyDevicePresence).not.toHaveBeenCalled();
  });

  it('marca la desconexión una sola vez y no la repite si ya estaba fuera de línea', async () => {
    prisma.dispositivo.findUnique.mockResolvedValue({
      id_dispositivo: 'CA-1',
      online_status: true,
      last_seen: new Date(),
      adulto: { id_adulto: 7, nombre: 'Ana' },
    });
    await service.handleEsp32Connection(connection);
    notifyDevicePresence.mockClear();
    connections.length = 0;

    prisma.dispositivo.findUnique.mockResolvedValue({
      id_dispositivo: 'CA-1',
      online_status: true,
      last_seen: new Date(Date.now() - 30000),
      adulto: { id_adulto: 7, nombre: 'Ana' },
    });
    await jest.advanceTimersByTimeAsync(30000);
    expect(prisma.dispositivo.update).toHaveBeenCalledWith({
      where: { id_dispositivo: 'CA-1' },
      data: { online_status: false },
    });
    expect(connections.every((event) => event.status === 'disconnected')).toBe(true);
    expect(notifyDevicePresence).toHaveBeenCalledTimes(1);
    expect(notifyDevicePresence).toHaveBeenCalledWith(7, 'Ana', 'CA-1', false);

    notifyDevicePresence.mockClear();
    prisma.dispositivo.findUnique.mockResolvedValue({
      id_dispositivo: 'CA-1',
      online_status: false,
      last_seen: new Date(Date.now() - 30000),
      adulto: { id_adulto: 7, nombre: 'Ana' },
    });
    await jest.advanceTimersByTimeAsync(30000);
    expect(notifyDevicePresence).not.toHaveBeenCalled();
  });

  it('un latido antes del plazo evita el aviso de desconexión', async () => {
    prisma.dispositivo.findUnique.mockResolvedValue({
      id_dispositivo: 'CA-1',
      online_status: true,
      last_seen: new Date(),
      adulto: { id_adulto: 7, nombre: 'Ana' },
    });
    await service.handleEsp32Connection(connection);
    notifyDevicePresence.mockClear();

    await jest.advanceTimersByTimeAsync(10000);
    prisma.dispositivo.findUnique.mockResolvedValue({
      id_dispositivo: 'CA-1',
      online_status: true,
      last_seen: new Date(),
      adulto: { id_adulto: 7, nombre: 'Ana' },
    });
    await service.handleEsp32MaxData({
      deviceId: 'CA-1',
      sensor_type: 'MAX30102',
      max_ir_value: 0,
      max_bpm: 72,
      max_avg_bpm: 72,
      max_connected: true,
    });
    notifyDevicePresence.mockClear();
    await jest.advanceTimersByTimeAsync(20000);
    expect(notifyDevicePresence).not.toHaveBeenCalled();
    expect(prisma.dispositivo.update.mock.calls.some((call) => call[0].data.online_status === false)).toBe(false);
  });
});
