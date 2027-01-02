import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CareAccessService } from '../access/care-access.service';
import {
  AlertMode,
  effectiveAlertMode,
  toAlertMode,
  toModoAlerta,
} from './alert-mode';

export type AlertPreferenceView = {
  userId: number;
  deviceId: string;
  alertMode: AlertMode;
  createdAt: Date | null;
  updatedAt: Date | null;
};

@Injectable()
export class AlertPreferenceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: CareAccessService,
  ) {}

  async getPreference(userId: number, deviceId: string): Promise<AlertPreferenceView> {
    const access = await this.access.assertCanAccessDevice(userId, this.requireDeviceId(deviceId));
    return this.preferenceView(userId, access.deviceId, access.ownerId);
  }

  async updatePreference(userId: number, deviceId: string, alertMode: AlertMode): Promise<AlertPreferenceView> {
    if (alertMode !== 'fullscreen' && alertMode !== 'notification') {
      throw new BadRequestException('alertMode debe ser fullscreen o notification');
    }
    const access = await this.access.assertCanAccessDevice(userId, this.requireDeviceId(deviceId));
    if (userId === access.ownerId && alertMode === 'notification') {
      throw new BadRequestException(
        'El dueño del dispositivo siempre recibe las emergencias en pantalla completa y no puede cambiarlo a notification',
      );
    }
    if (alertMode === 'notification') {
      await this.assertDeviceKeepsFullscreen(access, userId);
    }
    const storedMode = userId === access.ownerId ? 'fullscreen' : alertMode;
    const row = await this.prisma.preferenciaAlertaDispositivo.upsert({
      where: {
        id_usuario_id_dispositivo: {
          id_usuario: userId,
          id_dispositivo: access.deviceId,
        },
      },
      create: {
        id_usuario: userId,
        id_dispositivo: access.deviceId,
        alert_mode: toModoAlerta(storedMode),
      },
      update: {
        alert_mode: toModoAlerta(storedMode),
      },
    });
    return {
      userId,
      deviceId: access.deviceId,
      alertMode: effectiveAlertMode(userId, access.ownerId, toAlertMode(row.alert_mode)),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  /** Preferencia efectiva de cada destinatario: dueño siempre fullscreen; el resto usa fila o default. */
  async modesForUsers(
    deviceId: string,
    userIds: number[],
    ownerId: number | null,
  ): Promise<Map<number, AlertMode>> {
    const modes = new Map<number, AlertMode>();
    for (const userId of userIds) {
      modes.set(userId, effectiveAlertMode(userId, ownerId));
    }
    const id = deviceId.trim();
    if (!id || userIds.length === 0) {
      return modes;
    }
    const rows = await this.prisma.preferenciaAlertaDispositivo.findMany({
      where: { id_dispositivo: id, id_usuario: { in: userIds } },
      select: { id_usuario: true, alert_mode: true },
    });
    for (const row of rows) {
      modes.set(row.id_usuario, effectiveAlertMode(row.id_usuario, ownerId, toAlertMode(row.alert_mode)));
    }
    if (ownerId != null && modes.has(ownerId)) {
      modes.set(ownerId, 'fullscreen');
    }
    return modes;
  }

  private async assertDeviceKeepsFullscreen(
    access: { adultId: number; ownerId: number; deviceId: string },
    userId: number,
  ): Promise<void> {
    const audience = await this.access.alertAudienceForAdult(access.adultId);
    const caregiverIds = [...new Set([
      ...audience.userIds,
      ...(audience.ownerId != null ? [audience.ownerId] : []),
    ])];
    const modes = await this.modesForUsers(access.deviceId, caregiverIds, audience.ownerId ?? access.ownerId);
    modes.set(userId, effectiveAlertMode(userId, access.ownerId, 'notification'));
    const covered = [...modes.values()].some((mode) => mode === 'fullscreen');
    if (!covered) {
      throw new ConflictException(
        'Este dispositivo debe conservar al menos una persona con alerta en pantalla completa',
      );
    }
  }

  private async preferenceView(userId: number, deviceId: string, ownerId: number): Promise<AlertPreferenceView> {
    const row = await this.prisma.preferenciaAlertaDispositivo.findUnique({
      where: {
        id_usuario_id_dispositivo: {
          id_usuario: userId,
          id_dispositivo: deviceId,
        },
      },
    });
    if (!row) {
      return {
        userId,
        deviceId,
        alertMode: effectiveAlertMode(userId, ownerId),
        createdAt: null,
        updatedAt: null,
      };
    }
    return {
      userId,
      deviceId,
      alertMode: effectiveAlertMode(userId, ownerId, toAlertMode(row.alert_mode)),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  private requireDeviceId(deviceId: string): string {
    const id = typeof deviceId === 'string' ? deviceId.trim() : '';
    if (!id) {
      throw new BadRequestException('deviceId es obligatorio');
    }
    return id;
  }
}
