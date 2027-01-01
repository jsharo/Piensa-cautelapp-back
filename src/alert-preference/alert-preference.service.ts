import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CareAccessService } from '../access/care-access.service';
import {
  AlertMode,
  defaultAlertMode,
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
        alert_mode: toModoAlerta(alertMode),
      },
      update: {
        alert_mode: toModoAlerta(alertMode),
      },
    });
    return {
      userId,
      deviceId: access.deviceId,
      alertMode: toAlertMode(row.alert_mode),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  /** Preferencia efectiva de cada destinatario: fila guardada o default por rol. */
  async modesForUsers(
    deviceId: string,
    userIds: number[],
    ownerId: number | null,
  ): Promise<Map<number, AlertMode>> {
    const modes = new Map<number, AlertMode>();
    for (const userId of userIds) {
      modes.set(userId, defaultAlertMode(userId, ownerId));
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
      modes.set(row.id_usuario, toAlertMode(row.alert_mode));
    }
    return modes;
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
        alertMode: defaultAlertMode(userId, ownerId),
        createdAt: null,
        updatedAt: null,
      };
    }
    return {
      userId,
      deviceId,
      alertMode: toAlertMode(row.alert_mode),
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
