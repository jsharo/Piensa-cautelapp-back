import { Logger } from '@nestjs/common';
import { NotificationsService } from './notifications.service';
import { DeviceEventsService } from '../device/device-events.service';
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

describe('FCM de emergencia y ayuda', () => {
  const adult = {
    id_adulto: 1,
    nombre: 'Ana',
    fecha_nacimiento: new Date('1950-01-01'),
    afeccion: null,
    foto_url: null,
    dispositivo: { id_dispositivo: 'CA-1' },
  };

  function emergencyRow() {
    return {
      id_alerta: 9,
      id_adulto: 1,
      tipo: 'EMERGENCIA',
      estado: 'ESPERANDO',
      creada_en: new Date('2026-12-31T15:00:00.000Z'),
      pulso: 80,
      spo2: null,
      mensaje: 'Ana se ha caído.',
      atendiendo_en: null,
      finalizada_en: null,
      estado_paciente: null,
      id_usuario_atiende: null,
      atiende: null,
      adulto: adult,
    };
  }

  function helpRow() {
    return { ...emergencyRow(), id_alerta: 4, tipo: 'AYUDA', pulso: null, mensaje: 'Ana necesita ayuda.' };
  }

  it('envía al dueño un FCM data-only de alta prioridad y a los miembros el push normal', async () => {
    const sendMulticastNotification = jest.fn().mockResolvedValue({ failureCount: 0, responses: [] });
    const prisma: any = {
      alerta: { create: jest.fn().mockResolvedValue(emergencyRow()) },
      usuario: {
        findMany: jest.fn().mockResolvedValue([
          { id_usuario: 1, fcm_token: 'owner-token' },
          { id_usuario: 8, fcm_token: 'member-token' },
        ]),
        update: jest.fn(),
      },
    };
    const service = new NotificationsService(
      prisma,
      { sendMulticastNotification } as any,
      { alertAudienceForAdult: jest.fn().mockResolvedValue({ ownerId: 1, userIds: [1, 8] }) } as any,
      new DeviceEventsService(),
      defaultPreferences() as any,
    );

    await service.createDeviceAlert({ adultId: 1, tipo: 'EMERGENCIA' as any, mensaje: 'Ana se ha caído.', pulso: 80 });

    expect(sendMulticastNotification).toHaveBeenCalledTimes(2);
    expect(sendMulticastNotification.mock.calls[0][0]).toEqual(['owner-token']);
    expect(sendMulticastNotification.mock.calls[0][3]).toMatchObject({
      type: 'EMERGENCY_FULLSCREEN',
      alertId: '9',
      deviceId: 'CA-1',
      adultoNombre: 'Ana',
      bpm: '80',
      estado: 'ESPERANDO',
      fullscreen: 'true',
      pantalla_completa: 'true',
    });
    expect(sendMulticastNotification.mock.calls[0][4]).toEqual({ dataOnly: true, ttlMs: 60_000 });
    expect(sendMulticastNotification.mock.calls[1][0]).toEqual(['member-token']);
    expect(sendMulticastNotification.mock.calls[1][3]).toMatchObject({
      tipo: 'emergencia',
      fullscreen: 'false',
      pantalla_completa: 'false',
    });
    expect(sendMulticastNotification.mock.calls[1][4]).toBeUndefined();
  });

  it('limpia tokens UNREGISTERED y conserva el push normal de ayuda', async () => {
    const sendMulticastNotification = jest.fn().mockResolvedValue({
      failureCount: 1,
      responses: [{ success: false, error: { code: 'UNREGISTERED', message: 'UNREGISTERED' } }],
    });
    const prisma: any = {
      alerta: { create: jest.fn().mockResolvedValue(helpRow()) },
      usuario: {
        findMany: jest.fn().mockResolvedValue([{ id_usuario: 1, fcm_token: 'stale-token' }]),
        update: jest.fn().mockResolvedValue({}),
      },
    };
    const service = new NotificationsService(
      prisma,
      { sendMulticastNotification } as any,
      { alertAudienceForAdult: jest.fn().mockResolvedValue({ ownerId: 1, userIds: [1] }) } as any,
      new DeviceEventsService(),
      defaultPreferences() as any,
    );

    await service.createDeviceAlert({ adultId: 1, tipo: 'AYUDA' as any, mensaje: 'Ana necesita ayuda.', pulso: null });
    await Promise.resolve();

    expect(sendMulticastNotification).toHaveBeenCalledTimes(1);
    expect(sendMulticastNotification.mock.calls[0][1]).toBe('AYUDA');
    expect(sendMulticastNotification.mock.calls[0][3]).toMatchObject({
      tipo: 'ayuda',
      pantalla_completa: 'false',
      fullscreen: 'false',
    });
    expect(sendMulticastNotification.mock.calls[0][4]).toBeUndefined();
    expect(prisma.usuario.update).toHaveBeenCalledWith({
      where: { id_usuario: 1 },
      data: { fcm_token: null },
    });
  });

  it('en un dispositivo compartido respeta modos mixtos y limpia UNREGISTERED en ambos envíos', async () => {
    const sendMulticastNotification = jest
      .fn()
      .mockResolvedValueOnce({
        failureCount: 1,
        responses: [
          { success: false, error: { code: 'messaging/registration-token-not-registered' } },
          { success: true },
        ],
      })
      .mockResolvedValueOnce({
        failureCount: 1,
        responses: [{ success: false, error: { code: 'UNREGISTERED', message: 'UNREGISTERED' } }],
      });
    const prisma: any = {
      alerta: { create: jest.fn().mockResolvedValue(emergencyRow()) },
      usuario: {
        findMany: jest.fn().mockResolvedValue([
          { id_usuario: 1, fcm_token: 'owner-token' },
          { id_usuario: 8, fcm_token: 'member-full-token' },
          { id_usuario: 9, fcm_token: 'member-note-token' },
        ]),
        update: jest.fn().mockResolvedValue({}),
      },
    };
    const modesForUsers = jest.fn().mockResolvedValue(
      new Map<number, AlertMode>([
        [1, 'fullscreen'],
        [8, 'fullscreen'],
        [9, 'notification'],
      ]),
    );
    const service = new NotificationsService(
      prisma,
      { sendMulticastNotification } as any,
      { alertAudienceForAdult: jest.fn().mockResolvedValue({ ownerId: 1, userIds: [1, 8, 9] }) } as any,
      new DeviceEventsService(),
      { modesForUsers } as any,
    );

    await service.createDeviceAlert({ adultId: 1, tipo: 'EMERGENCIA' as any, mensaje: 'Ana se ha caído.', pulso: 80 });
    await Promise.resolve();

    expect(modesForUsers).toHaveBeenCalledWith('CA-1', [1, 8, 9], 1);
    expect(sendMulticastNotification).toHaveBeenCalledTimes(2);
    expect(sendMulticastNotification.mock.calls[0][0]).toEqual(['owner-token', 'member-full-token']);
    expect(sendMulticastNotification.mock.calls[0][3]).toMatchObject({
      type: 'EMERGENCY_FULLSCREEN',
      fullscreen: 'true',
    });
    expect(sendMulticastNotification.mock.calls[0][4]).toEqual({ dataOnly: true, ttlMs: 60_000 });
    expect(sendMulticastNotification.mock.calls[1][0]).toEqual(['member-note-token']);
    expect(sendMulticastNotification.mock.calls[1][3]).toMatchObject({
      tipo: 'emergencia',
      fullscreen: 'false',
      pantalla_completa: 'false',
    });
    expect(sendMulticastNotification.mock.calls[1][4]).toBeUndefined();
    expect(prisma.usuario.update).toHaveBeenCalledWith({
      where: { id_usuario: 1 },
      data: { fcm_token: null },
    });
    expect(prisma.usuario.update).toHaveBeenCalledWith({
      where: { id_usuario: 9 },
      data: { fcm_token: null },
    });
  });

  it('no despacha la emergencia como cubierta si nadie queda en fullscreen', async () => {
    const errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const sendMulticastNotification = jest.fn().mockResolvedValue({ failureCount: 0, responses: [] });
    const prisma: any = {
      alerta: { create: jest.fn().mockResolvedValue(emergencyRow()) },
      usuario: {
        findMany: jest.fn().mockResolvedValue([
          { id_usuario: 1, fcm_token: 'owner-token' },
          { id_usuario: 8, fcm_token: 'member-token' },
        ]),
        update: jest.fn(),
      },
    };
    const service = new NotificationsService(
      prisma,
      { sendMulticastNotification } as any,
      { alertAudienceForAdult: jest.fn().mockResolvedValue({ ownerId: 1, userIds: [1, 8] }) } as any,
      new DeviceEventsService(),
      {
        modesForUsers: jest.fn().mockResolvedValue(new Map<number, AlertMode>([
          [1, 'notification'],
          [8, 'notification'],
        ])),
      } as any,
    );

    await service.createDeviceAlert({ adultId: 1, tipo: 'EMERGENCIA' as any, mensaje: 'Ana se ha caído.', pulso: 80 });

    expect(sendMulticastNotification).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledWith(
      'Fallo de cobertura fullscreen deviceId=CA-1 alertId=9 destinatarios=1,8',
    );
    errorSpy.mockRestore();
  });

  it('sigue enviando ALERT_UPDATED de ayuda con el aviso de atención', async () => {
    const sendMulticastNotification = jest.fn().mockResolvedValue({ failureCount: 0, responses: [] });
    const waiting = { ...helpRow(), estado: 'ESPERANDO' };
    const attending = {
      ...helpRow(),
      estado: 'ATENDIENDO',
      id_usuario_atiende: 3,
      atiende: { id_usuario: 3, nombre: 'Luis', nombre_usuario: 'luis', especialidad: null },
    };
    const prisma: any = {
      alerta: {
        findUnique: jest.fn().mockResolvedValueOnce(waiting).mockResolvedValueOnce(attending),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      usuario: {
        findMany: jest.fn().mockResolvedValue([{ id_usuario: 1, fcm_token: 'owner-token' }]),
        update: jest.fn(),
      },
    };
    const service = new NotificationsService(
      prisma,
      { sendMulticastNotification } as any,
      {
        assertCanViewAdult: jest.fn().mockResolvedValue(undefined),
        alertAudienceForAdult: jest.fn().mockResolvedValue({ ownerId: 1, userIds: [1] }),
      } as any,
      new DeviceEventsService(),
      defaultPreferences() as any,
    );

    await service.attend(3, 4);

    expect(sendMulticastNotification).toHaveBeenCalledTimes(1);
    expect(sendMulticastNotification.mock.calls[0][2]).toBe('Luis está atendiendo esta solicitud de ayuda');
    expect(sendMulticastNotification.mock.calls[0][3]).toMatchObject({
      tipo: 'alert_updated',
      estado: 'ATENDIENDO',
    });
    expect(sendMulticastNotification.mock.calls[0][4]).toBeUndefined();
  });
});
