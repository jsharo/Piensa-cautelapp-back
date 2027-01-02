import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { EstadoAlerta, TipoAlerta } from '@prisma/client';
import { CreateNotificationDto } from './dto/create-notification.dto';
import { PrismaService } from '../prisma/prisma.service';
import { ESP32WebhookDto } from './dto/esp32-webhook.dto';
import { FirebaseService } from '../firebase/firebase.service';
import { CareAccessService } from '../access/care-access.service';
import { AlertPreferenceService } from '../alert-preference/alert-preference.service';
import { AlertMode, defaultAlertMode } from '../alert-preference/alert-mode';
import { DeviceEventsService } from '../device/device-events.service';
import { alertMessage, displayAlertMessage } from './alert-message';
import { validPulse } from './valid-pulse';
import { guayaquilDayKey, guayaquilMonthRange } from './guayaquil-range';
import { nameMatcher } from '../device/name-search';

const alertInclude = {
  adulto: { include: { dispositivo: true } },
  atiende: { select: { id_usuario: true, nombre: true, nombre_usuario: true, especialidad: true } },
} as const;

const EMERGENCY_FCM_TTL_MS = 60_000;

type AlertNotice = {
  id_alerta: number;
  tipo: TipoAlerta;
  id_adulto: number;
  pulso?: number | null;
  adulto?: { nombre: string; dispositivo?: { id_dispositivo: string } | null } | null;
};

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private prisma: PrismaService,
    private firebaseService: FirebaseService,
    private access: CareAccessService,
    private events: DeviceEventsService,
    private alertPreferences: AlertPreferenceService,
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

    const updated = await this.prisma.alerta.updateMany({
      where: { id_alerta: id, estado: EstadoAlerta.ESPERANDO },
      data: {
        estado: EstadoAlerta.ATENDIENDO,
        atendiendo_en: new Date(),
        id_usuario_atiende: userId,
      },
    });
    if (updated.count === 0) {
      throw new BadRequestException(
        current.tipo === TipoAlerta.AYUDA
          ? 'Esta alerta de ayuda ya está siendo atendida'
          : 'Un cuidador ya está yendo a atender esta emergencia',
      );
    }
    const notification = await this.findOneForUser(userId, id);
    const attender = notification.atendido_por;
    const nombre = attender?.nombre || 'Un cuidador';
    const mensaje =
      current.tipo === TipoAlerta.AYUDA
        ? `${nombre} está atendiendo esta solicitud de ayuda`
        : `${this.attenderLabel(attender)} ya está yendo a atender esta emergencia.`;
    await this.publishStatus(current.id_adulto, id, {
      estado: 'ATENDIENDO',
      mensaje,
      attender,
    });
    return notification;
  }

  async finalize(userId: number, id: number, estadoPaciente?: string) {
    const informe = estadoPaciente?.trim() || '';
    if (!informe) {
      throw new BadRequestException('El informe del estado del paciente es obligatorio');
    }
    const current = await this.prisma.alerta.findUnique({ where: { id_alerta: id } });
    if (!current) {
      throw new NotFoundException('Alerta no encontrada');
    }
    await this.access.assertCanViewAdult(userId, current.id_adulto);
    if (current.tipo === TipoAlerta.AYUDA) {
      throw new BadRequestException('Las alertas de ayuda no usan el cierre con informe');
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
        estado_paciente: informe,
      },
    });
    if (updated.count === 0) {
      throw new BadRequestException('La alerta no se puede finalizar');
    }
    const notification = await this.findOneForUser(userId, id);
    await this.publishStatus(current.id_adulto, id, {
      estado: 'FINALIZADO',
      mensaje: `La emergencia fue finalizada. Informe: ${informe}`,
      estadoPaciente: informe,
      attender: notification.atendido_por,
    });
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
    await this.publishAlert(notification);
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

  private async publishAlert(notification: AlertNotice & { mensaje: string | null }) {
    const audience = await this.access.alertAudienceForAdult(notification.id_adulto);
    const modes = notification.tipo === TipoAlerta.EMERGENCIA
      ? await this.alertModesForAudience(notification, audience)
      : null;
    const deviceId = notification.adulto?.dispositivo?.id_dispositivo || '';
    const uncoveredEmergency =
      notification.tipo === TipoAlerta.EMERGENCIA && !this.hasFullscreenCoverage(audience, modes);
    if (uncoveredEmergency) {
      this.logger.error(
        `Fallo de cobertura fullscreen deviceId=${deviceId} alertId=${notification.id_alerta} destinatarios=${audience.userIds.join(',') || 'ninguno'}`,
      );
    } else {
      await this.notifyCaregivers(notification.id_adulto, notification, audience, modes);
    }
    const adultName = notification.adulto?.nombre || 'Adulto mayor';
    const fecha = new Date().toISOString();
    for (const userId of audience.userIds) {
      const pantallaCompleta =
        notification.tipo === TipoAlerta.EMERGENCIA
        && this.modeForUser(modes, userId, audience.ownerId) === 'fullscreen';
      this.events.emitNotification({
        id_notificacion: notification.id_alerta,
        userId,
        tipo: notification.tipo,
        usuario: adultName,
        mensaje: displayAlertMessage(notification.tipo, adultName, notification.mensaje),
        fecha_hora: fecha,
        pulso: notification.pulso ?? null,
        pantalla_completa: pantallaCompleta,
        id_usuario_dueno: audience.ownerId,
      });
    }
  }

  private async publishStatus(
    adultId: number,
    alertId: number,
    update: {
      estado: string;
      mensaje: string;
      estadoPaciente?: string | null;
      attender?: { nombre: string; usuario?: string | null } | null;
    },
  ) {
    const audience = await this.access.alertAudienceForAdult(adultId);
    const fecha = new Date().toISOString();
    const attenderName = update.attender?.nombre || '';
    const attenderUser = update.attender?.usuario || '';
    for (const userId of audience.userIds) {
      this.events.emitNotification({
        id_notificacion: alertId,
        userId,
        tipo: 'ALERT_UPDATED',
        usuario: attenderName,
        mensaje: update.mensaje,
        fecha_hora: fecha,
        estado: update.estado,
        estado_paciente: update.estadoPaciente ?? null,
        atendido_por_nombre: attenderName,
        atendido_por_usuario: attenderUser,
        id_usuario_dueno: audience.ownerId,
        pantalla_completa: false,
      });
    }
    await this.notifyStatus(audience.userIds, alertId, adultId, update);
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
      const tokensToSend = await this.currentFcmTokens(userIds);
      if (tokensToSend.length === 0) {
        return;
      }
      const response = await this.firebaseService.sendMulticastNotification(
        tokensToSend.map((item) => item.token),
        online ? 'Pulsera conectada' : 'Pulsera desconectada',
        mensaje,
        {
          tipo: tipo.toLowerCase(),
          deviceId,
          adultoId: String(adultId),
          timestamp: fecha,
          adultoNombre: adultName,
        },
      );
      this.clearInvalidTokens(response, tokensToSend);
    } catch (error) {
      this.logger.error('Error notificando el estado de la pulsera', error);
    }
  }

  private async notifyCaregivers(
    adultoId: number,
    notification: AlertNotice,
    audience: { ownerId: number | null; userIds: number[] },
    modes?: Map<number, AlertMode> | null,
  ) {
    try {
      const tokensToSend = await this.currentFcmTokens(audience.userIds);
      if (notification.tipo === TipoAlerta.EMERGENCIA) {
        const effective = modes ?? await this.alertModesForAudience(notification, audience);
        if (!this.hasFullscreenCoverage(audience, effective)) {
          const deviceId = notification.adulto?.dispositivo?.id_dispositivo || '';
          this.logger.error(
            `Fallo de cobertura fullscreen deviceId=${deviceId} alertId=${notification.id_alerta} destinatarios=${audience.userIds.join(',') || 'ninguno'}`,
          );
          return;
        }
        const fullscreenTokens = tokensToSend.filter(
          (item) => this.modeForUser(effective, item.userId, audience.ownerId) === 'fullscreen',
        );
        const notificationTokens = tokensToSend.filter(
          (item) => this.modeForUser(effective, item.userId, audience.ownerId) === 'notification',
        );
        await this.sendFullscreenEmergencyFcm(fullscreenTokens, notification);
        await this.sendFCMToUsers(notificationTokens, notification, false, audience.ownerId);
        return;
      }
      await this.sendFCMToUsers(tokensToSend, notification, false, audience.ownerId);
    } catch (error) {
      this.logger.error('Error notificando a cuidadores', error);
    }
  }

  private async alertModesForAudience(
    notification: AlertNotice,
    audience: { ownerId: number | null; userIds: number[] },
  ): Promise<Map<number, AlertMode>> {
    const deviceId = notification.adulto?.dispositivo?.id_dispositivo || '';
    return this.alertPreferences.modesForUsers(deviceId, audience.userIds, audience.ownerId);
  }

  private modeForUser(
    modes: Map<number, AlertMode> | null | undefined,
    userId: number,
    ownerId: number | null,
  ): AlertMode {
    return modes?.get(userId) ?? defaultAlertMode(userId, ownerId);
  }

  private hasFullscreenCoverage(
    audience: { ownerId: number | null; userIds: number[] },
    modes: Map<number, AlertMode> | null | undefined,
  ): boolean {
    return audience.userIds.some((userId) => this.modeForUser(modes, userId, audience.ownerId) === 'fullscreen');
  }

  private async notifyStatus(
    userIds: number[],
    alertId: number,
    adultId: number,
    update: { estado: string; mensaje: string; estadoPaciente?: string | null; attender?: { nombre: string; usuario?: string | null } | null },
  ) {
    try {
      const tokensToSend = await this.currentFcmTokens(userIds);
      if (tokensToSend.length === 0) {
        return;
      }
      const title = update.estado === 'FINALIZADO' ? 'Emergencia finalizada' : 'Alerta en atención';
      const response = await this.firebaseService.sendMulticastNotification(
        tokensToSend.map((item) => item.token),
        title,
        update.mensaje,
        {
          tipo: 'alert_updated',
          notificationId: String(alertId),
          adultoId: String(adultId),
          estado: update.estado,
          estado_paciente: update.estadoPaciente || '',
          atendido_por_nombre: update.attender?.nombre || '',
          atendido_por_usuario: update.attender?.usuario || '',
          timestamp: new Date().toISOString(),
        },
      );
      this.clearInvalidTokens(response, tokensToSend);
    } catch (error) {
      this.logger.error('Error notificando el cambio de la alerta', error);
    }
  }

  private async sendFullscreenEmergencyFcm(
    tokensToSend: Array<{ token: string; userId: number }>,
    notification: AlertNotice,
  ) {
    if (tokensToSend.length === 0) {
      return;
    }
    const adultoNombre = notification.adulto?.nombre || 'Adulto Mayor';
    const title = 'EMERGENCIA';
    const body = alertMessage(TipoAlerta.EMERGENCIA, adultoNombre);
    const response = await this.firebaseService.sendMulticastNotification(
      tokensToSend.map((item) => item.token),
      title,
      body,
      {
        type: 'EMERGENCY_FULLSCREEN',
        alertId: String(notification.id_alerta),
        deviceId: notification.adulto?.dispositivo?.id_dispositivo || '',
        adultoNombre,
        bpm: notification.pulso != null ? String(notification.pulso) : '',
        estado: 'ESPERANDO',
        fullscreen: 'true',
        tipo: 'emergencia',
        notificationId: String(notification.id_alerta),
        pantalla_completa: 'true',
      },
      { dataOnly: true, ttlMs: EMERGENCY_FCM_TTL_MS },
    );
    this.clearInvalidTokens(response, tokensToSend);
  }

  private async sendFCMToUsers(
    tokensToSend: Array<{ token: string; userId: number }>,
    notification: AlertNotice,
    pantallaCompleta: boolean,
    ownerId: number | null,
  ) {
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
        pantalla_completa: pantallaCompleta ? 'true' : 'false',
        fullscreen: pantallaCompleta ? 'true' : 'false',
        id_usuario_dueno: ownerId != null ? String(ownerId) : '',
        alertId: String(notification.id_alerta),
        deviceId: notification.adulto?.dispositivo?.id_dispositivo || '',
        bpm: notification.pulso != null ? String(notification.pulso) : '',
        estado: 'ESPERANDO',
      },
    );
    this.clearInvalidTokens(response, tokensToSend);
  }

  private async currentFcmTokens(userIds: number[]): Promise<Array<{ token: string; userId: number }>> {
    if (userIds.length === 0) {
      return [];
    }
    const users = await this.prisma.usuario.findMany({
      where: { id_usuario: { in: userIds }, fcm_token: { not: null } },
      select: { id_usuario: true, fcm_token: true },
    });
    return users
      .map((user) => ({ token: user.fcm_token?.trim() || '', userId: user.id_usuario }))
      .filter((item) => item.token.length > 0);
  }

  private clearInvalidTokens(
    response: { failureCount?: number; responses: Array<{ success: boolean; error?: unknown }> } | null | undefined,
    tokensToSend: Array<{ token: string; userId: number }>,
  ) {
    if (!response?.failureCount) {
      return;
    }
    response.responses.forEach((resp, idx) => {
      if (!resp.success && this.isInvalidFcmToken(resp.error) && tokensToSend[idx]) {
        this.prisma.usuario.update({
          where: { id_usuario: tokensToSend[idx].userId },
          data: { fcm_token: null },
        }).catch((err) => this.logger.error('Error limpiando token inválido', err));
      }
    });
  }

  private isInvalidFcmToken(error: unknown): boolean {
    const code = String((error as { code?: string })?.code || '');
    const message = String((error as { message?: string })?.message || '');
    return (
      code === 'messaging/invalid-registration-token'
      || code === 'messaging/registration-token-not-registered'
      || code === 'UNREGISTERED'
      || message.includes('UNREGISTERED')
    );
  }

  private attenderLabel(attender?: { nombre: string; usuario?: string | null } | null): string {
    if (!attender?.nombre) {
      return 'Un cuidador';
    }
    return attender.usuario ? `${attender.nombre} (@${attender.usuario})` : attender.nombre;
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
    atiende: { id_usuario: number; nombre: string; nombre_usuario: string; especialidad: string | null } | null;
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
      atendido_por: row.atiende
        ? {
            id_usuario: row.atiende.id_usuario,
            nombre: row.atiende.nombre,
            usuario: row.atiende.nombre_usuario,
            especialidad: row.atiende.especialidad,
          }
        : null,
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
