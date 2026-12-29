import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { EstadoAlerta, TipoAlerta } from '@prisma/client';
import { CreateNotificationDto } from './dto/create-notification.dto';
import { UpdateNotificationDto } from './dto/update-notification.dto';
import { PrismaService } from '../prisma/prisma.service';
import { ESP32WebhookDto } from './dto/esp32-webhook.dto';
import { FirebaseService } from '../firebase/firebase.service';
import { CareAccessService } from '../access/care-access.service';

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private prisma: PrismaService,
    private firebaseService: FirebaseService,
    private access: CareAccessService,
  ) {}

  async create(userId: number, createNotificationDto: CreateNotificationDto) {
    await this.access.assertCanViewAdult(userId, createNotificationDto.id_adulto);
    const tipo = createNotificationDto.tipo === 'AYUDA' ? TipoAlerta.AYUDA : TipoAlerta.EMERGENCIA;
    const notification = await this.prisma.alerta.create({
      data: {
        id_adulto: createNotificationDto.id_adulto,
        tipo,
        pulso: createNotificationDto.pulso,
        mensaje: createNotificationDto.mensaje,
        creada_en: createNotificationDto.fecha_hora ? new Date(createNotificationDto.fecha_hora) : new Date(),
      },
      include: { adulto: { include: { dispositivo: true } } },
    });
    await this.notifyCaregivers(notification.id_adulto, notification);
    return this.toLegacy(notification);
  }

  async findByUser(userId: number, filters?: { desde?: string; hasta?: string; tipo?: string }) {
    const adultIds = await this.access.visibleAdultIds(userId);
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
      include: {
        adulto: { include: { dispositivo: true } },
        atiende: { select: { id_usuario: true, nombre: true, especialidad: true } },
      },
      orderBy: { creada_en: 'desc' },
      take: 100,
    });
    return rows.map((row) => this.toLegacy(row));
  }

  async findOneForUser(userId: number, id: number) {
    const notification = await this.prisma.alerta.findUnique({
      where: { id_alerta: id },
      include: {
        adulto: { include: { dispositivo: true } },
        atiende: { select: { id_usuario: true, nombre: true, especialidad: true } },
      },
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
      throw new BadRequestException('Esta alerta ya está siendo atendida');
    }
    return this.findOneForUser(userId, id);
  }

  async finalize(userId: number, id: number, estadoPaciente?: string) {
    const current = await this.prisma.alerta.findUnique({ where: { id_alerta: id } });
    if (!current) {
      throw new NotFoundException('Alerta no encontrada');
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
    return this.findOneForUser(userId, id);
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

    const resolvedTipo =
      dto.tipo ?? (dto.tipo_alerta === 'manual' ? 'AYUDA' : 'EMERGENCIA');
    const tipo = resolvedTipo === 'AYUDA' ? TipoAlerta.AYUDA : TipoAlerta.EMERGENCIA;
    const mensaje =
      tipo === TipoAlerta.AYUDA
        ? `${adulto.nombre} necesita ayuda.`
        : `${adulto.nombre} necesita asistencia de inmediato.`;

    const notification = await this.prisma.alerta.create({
      data: {
        id_adulto: adulto.id_adulto,
        tipo,
        mensaje,
        creada_en: dto.fecha_hora ? new Date(dto.fecha_hora) : new Date(),
      },
      include: { adulto: { include: { dispositivo: true } } },
    });
    await this.notifyCaregivers(adulto.id_adulto, notification);
    return { success: true, id_notificacion: notification.id_alerta };
  }

  async createDeviceAlert(params: {
    adultId: number;
    tipo: TipoAlerta;
    mensaje: string;
    pulso?: number;
    spo2?: number;
  }) {
    const notification = await this.prisma.alerta.create({
      data: {
        id_adulto: params.adultId,
        tipo: params.tipo,
        mensaje: params.mensaje,
        pulso: params.pulso,
        spo2: params.spo2,
      },
      include: { adulto: { include: { dispositivo: true } } },
    });
    await this.notifyCaregivers(params.adultId, notification);
    return notification;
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

  private async sendFCMToUsers(users: Array<{ id_usuario: number; nombre: string; fcm_token: string | null }>, notification: any) {
    const tokensToSend = users
      .filter((user) => user.fcm_token)
      .map((user) => ({ token: user.fcm_token as string, userId: user.id_usuario, nombre: user.nombre }));
    if (tokensToSend.length === 0) {
      return;
    }

    const tipo = notification.tipo;
    const adultoNombre = notification.adulto?.nombre || 'Adulto Mayor';
    const title = tipo === 'AYUDA' ? 'AYUDA' : 'EMERGENCIA';
    const body = tipo === 'AYUDA'
      ? `${adultoNombre} necesita ayuda.`
      : `${adultoNombre} necesita asistencia de inmediato.`;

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

  private toLegacy(row: any) {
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
      mensaje: row.mensaje,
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
            sharedInGroups: [],
          }
        : undefined,
    };
  }
}
