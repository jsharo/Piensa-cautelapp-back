import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { EstadoAlerta, TipoAlerta } from '@prisma/client';
import { CreateNotificationDto } from './dto/create-notification.dto';
import { PrismaService } from '../prisma/prisma.service';
import { ESP32WebhookDto } from './dto/esp32-webhook.dto';
import { FirebaseService } from '../firebase/firebase.service';
import { CareAccessService } from '../access/care-access.service';
import { DeviceEventsService } from '../device/device-events.service';
import { alertMessage, displayAlertMessage } from './alert-message';
import { validPulse } from './valid-pulse';
import { guayaquilDayKey, guayaquilMonthRange } from './guayaquil-range';
import { nameMatcher } from '../device/name-search';

const alertInclude = {
  adulto: { include: { dispositivo: true } },
  atiende: { select: { id_usuario: true, nombre: true, especialidad: true } },
} as const;

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private prisma: PrismaService,
    private firebaseService: FirebaseService,
    private access: CareAccessService,
    private events: DeviceEventsService,
  ) {}

  async create(userId: number, createNotificationDto: CreateNotificationDto) {
    await this.access.assertCanViewAdult(userId, createNotificationDto.id_adulto);
    const tipo = createNotificationDto.tipo === 'AYUDA' ? TipoAlerta.AYUDA : TipoAlerta.EMERGENCIA;
    const adult = await this.prisma.adultoMayor.findUnique({
      where: { id_adulto: createNotificationDto.id_adulto },
      select: { nombre: true },
    });
    const notification = await this.prisma.alerta.create({
      data: {
        id_adulto: createNotificationDto.id_adulto,
        tipo,
        pulso: validPulse(createNotificationDto.pulso),
        mensaje: createNotificationDto.mensaje?.trim() || alertMessage(tipo, adult?.nombre || 'Adulto mayor'),
        creada_en: createNotificationDto.fecha_hora ? new Date(createNotificationDto.fecha_hora) : new Date(),
      },
      include: alertInclude,
    });
    await this.publishAlert(notification);
    return this.toLegacy(notification);
  }

  async findByUser(userId: number, filters?: { desde?: string; hasta?: string; tipo?: string; q?: string }) {
    const adultIds = await this.visibleAdultIdsMatching(userId, filters?.q);
    if (adultIds.length === 0) {
      return [];
    }

    const tipo = filters?.tipo === 'EMERGENCIA' || filters?.tipo === 'AYUDA' ? filters.tipo : undefined;
    // AYUDA se lista aunque haya quedado en Esperando, Atendiendo o Finalizado.
    const rows = await this.prisma.alerta.findMany({
      where: {
        id_adulto: { in: adultIds },
        ...(tipo ? { tipo } : {}),
        ...(filters?.desde || filters?.hasta
          ? {
              creada_en: {
                ...(filters.desde ? { gte: new Date(filters.desde) } : {}),
                ...(filters.hasta ? { lt: new Date(filters.hasta) } : {}),
              },
            }
          : {}),
      },
      include: alertInclude,
      orderBy: { creada_en: 'desc' },
      take: 200,
    });
    return rows.map((row) => this.toLegacy(row));
  }

  async calendarDays(userId: number, year: number, month: number, query?: string) {
    if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
      throw new BadRequestException('Indica un año y un mes válidos');
    }
    const adultIds = await this.visibleAdultIdsMatching(userId, query);
    if (adultIds.length === 0) {
      return { zona: 'America/Guayaquil', dias: [] as string[] };
    }
    const range = guayaquilMonthRange(year, month);
    const rows = await this.prisma.alerta.findMany({
      where: {
        id_adulto: { in: adultIds },
        creada_en: { gte: range.desde, lt: range.hasta },
      },
      select: { creada_en: true },
    });
    const dias = [...new Set(rows.map((row) => guayaquilDayKey(row.creada_en)))].sort();
    return { zona: 'America/Guayaquil', dias };
  }

  async findOneForUser(userId: number, id: number) {
    const notification = await this.prisma.alerta.findUnique({
      where: { id_alerta: id },
      include: alertInclude,
    });
    if (!notification) {
      throw new NotFoundException(`Alerta con ID ${id} no encontrada`);
    }
    await this.access.assertCanViewAdult(userId, notification.id_adulto);
    return this.toLegacy(notification);
  }

  async attend(userId: number, id: number) {
    const current = await this.prisma.alerta.findUnique({ where: { id_alerta: id } });
    if (!current) {
      throw new NotFoundException('Alerta no encontrada');
    }
    await this.access.assertCanViewAdult(userId, current.id_adulto);
    if (current.tipo === TipoAlerta.AYUDA) {
      throw new BadRequestException('Las alertas de ayuda no usan el flujo de atención');
    }

    const updated = await this.prisma.alerta.updateMany({
      where: { id_alerta: id, estado: EstadoAlerta.ESPERANDO },
      data: {
        estado: EstadoAlerta.ATENDIENDO,
        atendiendo_en: new Date(),
        id_usuario_atiende: userId,
      },
    });
    if (updated.count === 0) {
      throw new BadRequestException('Un cuidador ya está yendo a atender esta emergencia');
    }
    const notification = await this.findOneForUser(userId, id);
    await this.publishStatus(current.id_adulto, id, 'ATENDIENDO');
    return notification;
  }

  async finalize(userId: number, id: number, estadoPaciente?: string) {
    const current = await this.prisma.alerta.findUnique({ where: { id_alerta: id } });
    if (!current) {
      throw new NotFoundException('Alerta no encontrada');
    }
    await this.access.assertCanViewAdult(userId, current.id_adulto);
    if (current.tipo === TipoAlerta.AYUDA) {
      throw new BadRequestException('Las alertas de ayuda no usan el flujo de atención');
    }
    if (current.id_usuario_atiende !== userId) {
      throw new ForbiddenException('Solo quien atiende puede finalizar la alerta');
    }

    const updated = await this.prisma.alerta.updateMany({
      where: {
        id_alerta: id,
        estado: EstadoAlerta.ATENDIENDO,
        id_usuario_atiende: userId,
      },
      data: {
        estado: EstadoAlerta.FINALIZADO,
        finalizada_en: new Date(),
        id_usuario_finaliza: userId,
        estado_paciente: estadoPaciente?.trim() || null,
      },
    });
    if (updated.count === 0) {
      throw new BadRequestException('La alerta no se puede finalizar');
    }
    const notification = await this.findOneForUser(userId, id);
    await this.publishStatus(current.id_adulto, id, 'FINALIZADO');
    return notification;
  }

  async processESP32Webhook(dto: ESP32WebhookDto) {
    const deviceId = dto.deviceId?.trim();
    if (!deviceId) {
      throw new BadRequestException('deviceId is required');
    }

    const adulto = await this.prisma.adultoMayor.findUnique({
      where: { id_dispositivo: deviceId },
    });
    if (!adulto) {
      throw new NotFoundException(`No se encontró un adulto asociado al dispositivo ${deviceId}`);
    }

    const tipo = dto.tipo === 'AYUDA' ? TipoAlerta.AYUDA : TipoAlerta.EMERGENCIA;

    const notification = await this.prisma.alerta.create({
      data: {
        id_adulto: adulto.id_adulto,
        tipo,
        mensaje: alertMessage(tipo, adulto.nombre),
        creada_en: dto.fecha_hora ? new Date(dto.fecha_hora) : new Date(),
      },
      include: alertInclude,
    });
    await this.publishAlert(notification);
    return { success: true, id_notificacion: notification.id_alerta };
  }

  async createDeviceAlert(params: {
    adultId: number;
    tipo: TipoAlerta;
    mensaje: string;
    pulso: number | null;
  }) {
    const notification = await this.prisma.alerta.create({
      data: {
        id_adulto: params.adultId,
        tipo: params.tipo,
        mensaje: params.mensaje,
        pulso: params.pulso,
      },
      include: alertInclude,
    });
    await this.notifyCaregivers(params.adultId, notification);
    return notification;
  }

  /** Acota la búsqueda al adulto visible; el nombre se compara sin mayúsculas ni acentos. */
  private async visibleAdultIdsMatching(userId: number, query?: string): Promise<number[]> {
    const adultIds = await this.access.visibleAdultIds(userId);
    const text = typeof query === 'string' ? query.trim() : '';
    if (!text || adultIds.length === 0) {
      return adultIds;
    }
    if (text.length > 120) {
      throw new BadRequestException('La búsqueda no puede superar 120 caracteres');
    }
    const adults = await this.prisma.adultoMayor.findMany({
      where: { id_adulto: { in: adultIds } },
      select: { id_adulto: true, nombre: true },
    });
    const matches = nameMatcher(text);
    return adults.filter((adult) => matches(adult.nombre)).map((adult) => adult.id_adulto);
  }

  private async publishAlert(
    notification: { id_alerta: number; tipo: TipoAlerta; id_adulto: number; mensaje: string | null; adulto?: { nombre: string } | null },
  ) {
    await this.notifyCaregivers(notification.id_adulto, notification);
    const userIds = await this.access.caregiverIdsForAdult(notification.id_adulto);
    const adultName = notification.adulto?.nombre || 'Adulto mayor';
    for (const userId of userIds) {
      this.events.emitNotification({
        id_notificacion: notification.id_alerta,
        userId,
        tipo: notification.tipo,
        usuario: adultName,
        mensaje: displayAlertMessage(notification.tipo, adultName, notification.mensaje),
        fecha_hora: new Date().toISOString(),
      });
    }
  }

  private async publishStatus(adultId: number, alertId: number, estado: string) {
    const userIds = await this.access.caregiverIdsForAdult(adultId);
    for (const userId of userIds) {
      this.events.emitNotification({
        id_notificacion: alertId,
        userId,
        tipo: 'ALERT_UPDATED',
        usuario: '',
        mensaje: estado,
        fecha_hora: new Date().toISOString(),
      });
    }
  }

  async notifyDevicePresence(adultId: number, adultName: string, deviceId: string, online: boolean) {
    const userIds = await this.access.caregiverIdsForAdult(adultId);
    const tipo = online ? 'DISPOSITIVO_CONECTADO' : 'DISPOSITIVO_DESCONECTADO';
    const mensaje = online
      ? `La pulsera de ${adultName} se conectó.`
      : `La pulsera de ${adultName} se desconectó.`;
    const fecha = new Date().toISOString();
    for (const userId of userIds) {
      this.events.emitNotification({
        id_notificacion: 0,
        userId,
        tipo,
        usuario: adultName,
        mensaje,
        fecha_hora: fecha,
      });
    }
    try {
      const users = await this.prisma.usuario.findMany({
        where: { id_usuario: { in: userIds }, fcm_token: { not: null } },
        select: { id_usuario: true, fcm_token: true },
      });
      const tokens = users.filter((user) => user.fcm_token).map((user) => user.fcm_token as string);
      if (tokens.length === 0) {
        return;
      }
      await this.firebaseService.sendMulticastNotification(tokens, online ? 'Pulsera conectada' : 'Pulsera desconectada', mensaje, {
        tipo: tipo.toLowerCase(),
        deviceId,
        adultoId: String(adultId),
        timestamp: fecha,
        adultoNombre: adultName,
      });
    } catch (error) {
      this.logger.error('Error notificando el estado de la pulsera', error);
    }
  }

  private async notifyCaregivers(adultoId: number, notification: { id_alerta: number; tipo: TipoAlerta; id_adulto: number; adulto?: { nombre: string } | null }) {
    try {
      const userIds = await this.access.caregiverIdsForAdult(adultoId);
      const users = await this.prisma.usuario.findMany({
        where: { id_usuario: { in: userIds }, fcm_token: { not: null } },
      });
      await this.sendFCMToUsers(users, notification);
    } catch (error) {
      this.logger.error('Error notificando a cuidadores', error);
    }
  }

  private async sendFCMToUsers(users: Array<{ id_usuario: number; nombre: string; fcm_token: string | null }>, notification: { id_alerta: number; tipo: TipoAlerta; id_adulto: number; adulto?: { nombre: string } | null }) {
    const tokensToSend = users
      .filter((user) => user.fcm_token)
      .map((user) => ({ token: user.fcm_token as string, userId: user.id_usuario }));
    if (tokensToSend.length === 0) {
      return;
    }

    const tipo = notification.tipo;
    const adultoNombre = notification.adulto?.nombre || 'Adulto Mayor';
    const title = tipo === 'AYUDA' ? 'AYUDA' : 'EMERGENCIA';
    const body = alertMessage(tipo, adultoNombre);

    const response = await this.firebaseService.sendMulticastNotification(
      tokensToSend.map((item) => item.token),
      title,
      body,
      {
        tipo: String(tipo).toLowerCase(),
        notificationId: String(notification.id_alerta),
        adultoId: String(notification.id_adulto),
        timestamp: new Date().toISOString(),
        adultoNombre,
      },
    );

    if (response?.failureCount) {
      response.responses.forEach((resp, idx) => {
        if (!resp.success && resp.error) {
          const errorCode = (resp.error as { code?: string }).code;
          if (errorCode === 'messaging/invalid-registration-token' || errorCode === 'messaging/registration-token-not-registered') {
            this.prisma.usuario.update({
              where: { id_usuario: tokensToSend[idx].userId },
              data: { fcm_token: null },
            }).catch((err) => this.logger.error('Error limpiando token inválido', err));
          }
        }
      });
    }
  }

  private toLegacy(row: {
    id_alerta: number;
    id_adulto: number;
    tipo: TipoAlerta;
    estado: EstadoAlerta;
    creada_en: Date;
    pulso: number | null;
    spo2: number | null;
    mensaje: string | null;
    atendiendo_en: Date | null;
    finalizada_en: Date | null;
    estado_paciente: string | null;
    atiende: { id_usuario: number; nombre: string; especialidad: string | null } | null;
    adulto: {
      id_adulto: number;
      nombre: string;
      fecha_nacimiento: Date;
      afeccion: string | null;
      foto_url: string | null;
      dispositivo: unknown;
    } | null;
  }) {
    const adultName = row.adulto?.nombre || 'Adulto mayor';
    return {
      id_notificacion: row.id_alerta,
      id_alerta: row.id_alerta,
      id_adulto: row.id_adulto,
      tipo: row.tipo,
      estado: row.estado,
      fecha_hora: row.creada_en,
      creada_en: row.creada_en,
      pulso: row.pulso,
      spo2: row.spo2,
      mensaje: displayAlertMessage(row.tipo, adultName, row.mensaje),
      atendiendo_en: row.atendiendo_en,
      finalizada_en: row.finalizada_en,
      estado_paciente: row.estado_paciente,
      atendido_por: row.atiende ?? null,
      adulto: row.adulto
        ? {
            id_adulto: row.adulto.id_adulto,
            nombre: row.adulto.nombre,
            fecha_nacimiento: row.adulto.fecha_nacimiento,
            afeccion: row.adulto.afeccion,
            foto_url: row.adulto.foto_url,
            dispositivo: row.adulto.dispositivo,
          }
        : undefined,
    };
  }
}
