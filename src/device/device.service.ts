import { BadRequestException, ForbiddenException, Injectable, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { TipoAlerta } from '@prisma/client';
import { UpdateDeviceDto } from './dto/update-device.dto';
import { VincularDispositivoDto } from './dto/vincular-dispositivo.dto';
import { UpdateAdultoMayorDto } from './dto/update-adulto-mayor.dto';
import { Esp32ConnectionDto } from './dto/esp32-connection.dto';
import { Esp32MaxDataDto } from './dto/esp32-max-data.dto';
import { Esp32MpuAlertDto } from './dto/esp32-mpu-alert.dto';
import { Esp32ButtonAlertDto } from './dto/esp32-button-alert.dto';
import { PrismaService } from '../prisma/prisma.service';
import { DeviceEventsService } from './device-events.service';
import { CareAccessService } from '../access/care-access.service';
import { NotificationsService } from '../notifications/notifications.service';
import { alertMessage } from '../notifications/alert-message';
import { validPulse } from '../notifications/valid-pulse';
import { CloudinaryService } from '../media/cloudinary.service';
import { nameMatcher } from './name-search';

const MAX_DB_INT = 2147483647;

@Injectable()
export class DeviceService implements OnModuleInit, OnModuleDestroy {
  private deviceHeartbeats = new Map<string, NodeJS.Timeout>();
  private setupNotices = new Map<string, number>();
  // La pulsera envía datos cada 5 s y el HTTP puede tardar hasta 10 s.
  private readonly DISCONNECT_TIMEOUT_MS = 30000;
  private readonly SETUP_NOTICE_MS = 10000;

  constructor(
    private prisma: PrismaService,
    private deviceEventsService: DeviceEventsService,
    private access: CareAccessService,
    private notifications: NotificationsService,
    private media: CloudinaryService,
  ) {}

  async onModuleInit() {
    const devices = await this.prisma.dispositivo.findMany({
      where: { online_status: true },
      select: { id_dispositivo: true, last_seen: true },
    });
    const now = Date.now();
    for (const device of devices) {
      const elapsed = device.last_seen ? now - device.last_seen.getTime() : this.DISCONNECT_TIMEOUT_MS;
      const remaining = this.DISCONNECT_TIMEOUT_MS - elapsed;
      this.scheduleDisconnect(device.id_dispositivo, remaining > 0 ? remaining : 0);
    }
  }

  onModuleDestroy() {
    for (const timeoutId of this.deviceHeartbeats.values()) {
      clearTimeout(timeoutId);
    }
    this.deviceHeartbeats.clear();
  }

  private updateDeviceHeartbeat(deviceId: string) {
    this.scheduleDisconnect(deviceId, this.DISCONNECT_TIMEOUT_MS);
  }

  private scheduleDisconnect(deviceId: string, delayMs: number) {
    clearTimeout(this.deviceHeartbeats.get(deviceId));
    const timeoutId = setTimeout(() => {
      void this.handleDeviceTimeout(deviceId);
    }, delayMs);
    this.deviceHeartbeats.set(deviceId, timeoutId);
  }

  private isRecentlyOnline(device: { online_status: boolean; last_seen: Date | null } | null) {
    if (!device?.online_status || !device.last_seen) {
      return false;
    }
    return Date.now() - device.last_seen.getTime() < this.DISCONNECT_TIMEOUT_MS;
  }

  private async handleDeviceTimeout(deviceId: string) {
    const dispositivo = await this.prisma.dispositivo.findUnique({
      where: { id_dispositivo: deviceId },
      include: { adulto: true },
    });
    if (!dispositivo) {
      this.deviceHeartbeats.delete(deviceId);
      return;
    }
    if (dispositivo.last_seen) {
      const elapsed = Date.now() - dispositivo.last_seen.getTime();
      if (elapsed < this.DISCONNECT_TIMEOUT_MS) {
        this.scheduleDisconnect(deviceId, this.DISCONNECT_TIMEOUT_MS - elapsed);
        return;
      }
    }
    this.deviceHeartbeats.delete(deviceId);
    if (!dispositivo.online_status) {
      return;
    }
    await this.prisma.dispositivo.update({
      where: { id_dispositivo: deviceId },
      data: { online_status: false },
    });
    if (dispositivo.adulto) {
      await this.announcePresence(deviceId, dispositivo.adulto.id_adulto, dispositivo.adulto.nombre, false);
    }
  }

  private async announcePresence(
    deviceId: string,
    adultId: number,
    adultName: string,
    online: boolean,
    connection?: { ssid: string; ip?: string; rssi: number },
  ) {
    const userIds = await this.access.caregiverIdsForAdult(adultId);
    if (userIds.length === 0) {
      return;
    }
    if (online) {
      for (const userId of userIds) {
        this.deviceEventsService.emitDeviceConnection({
          deviceId,
          userId,
          ssid: connection?.ssid ?? '',
          ip: connection?.ip,
          rssi: connection?.rssi ?? 0,
          status: 'connected',
        });
      }
    } else {
      this.deviceEventsService.emitDeviceDisconnection(deviceId, userIds);
    }
    await this.notifications.notifyDevicePresence(adultId, adultName, deviceId, online);
  }

  private emitSetupConnection(dto: Esp32ConnectionDto, userId: number) {
    const key = `${dto.deviceId}:${userId}`;
    const previous = this.setupNotices.get(key) ?? 0;
    if (Date.now() - previous < this.SETUP_NOTICE_MS) {
      return;
    }
    this.setupNotices.set(key, Date.now());
    this.deviceEventsService.emitDeviceConnection({
      deviceId: dto.deviceId,
      userId,
      ssid: dto.ssid,
      ip: dto.ip,
      rssi: dto.rssi || 0,
      status: 'connected',
    });
  }

  async findOne(id: string) {
    const device = await this.prisma.dispositivo.findUnique({ where: { id_dispositivo: id } });
    if (!device) throw new NotFoundException('Dispositivo no encontrado');
    return device;
  }

  async update(id: string, dto: UpdateDeviceDto) {
    return this.prisma.dispositivo.update({ where: { id_dispositivo: id }, data: dto });
  }

  async stopMonitoringDevice(userId: number, adultoId: number) {
    if (!Number.isInteger(adultoId) || adultoId < 1 || adultoId > MAX_DB_INT) {
      throw new BadRequestException('Identificador de adulto inválido');
    }
    await this.access.assertOwner(userId, adultoId);
    const afectados = await this.access.caregiverIdsForAdult(adultoId);

    // Las alertas y los vínculos con grupos se borran en cascada con el adulto.
    const adulto = await this.prisma.$transaction(async (tx) => {
      const eliminado = await tx.adultoMayor.delete({
        where: { id_adulto: adultoId, id_usuario_propietario: userId },
      });
      await tx.dispositivo.delete({ where: { id_dispositivo: eliminado.id_dispositivo } });
      await tx.auditoria.create({
        data: {
          id_usuario: userId,
          accion: 'DEJAR_DE_MONITOREAR',
          entidad: 'adulto_mayor',
          id_entidad: String(adultoId),
        },
      });
      return eliminado;
    });

    this.forgetDeviceRuntime(adulto.id_dispositivo);
    for (const affectedId of afectados) {
      this.deviceEventsService.emitNotification({
        id_notificacion: 0,
        userId: affectedId,
        tipo: 'BPM_UPDATE',
        usuario: adulto.nombre,
        fecha_hora: new Date().toISOString(),
        pulso: null,
      });
    }
    return { success: true, message: 'Dispositivo eliminado completamente' };
  }

  async vincularDispositivoAUsuario(userId: number, dto: VincularDispositivoDto) {
    const usuario = await this.prisma.usuario.findUnique({ where: { id_usuario: userId } });
    if (!usuario) throw new NotFoundException('Usuario no encontrado');

    const fecha = dto.fecha_nacimiento ? new Date(dto.fecha_nacimiento) : new Date('1950-01-01');
    const nombre = dto.nombre_adulto?.trim() || `Dispositivo ${dto.id_dispositivo}`;

    const result = await this.prisma.$transaction(async (tx) => {
      const dispositivo = await tx.dispositivo.upsert({
        where: { id_dispositivo: dto.id_dispositivo },
        update: { online_status: true, last_seen: new Date() },
        create: { id_dispositivo: dto.id_dispositivo, online_status: true, last_seen: new Date() },
      });

      const existente = await tx.adultoMayor.findUnique({
        where: { id_dispositivo: dispositivo.id_dispositivo },
      });

      if (existente) {
        if (existente.id_usuario_propietario !== userId) {
          throw new ForbiddenException('Esta pulsera ya pertenece a otro usuario');
        }
        const adulto = await tx.adultoMayor.update({
          where: { id_adulto: existente.id_adulto },
          data: {
            nombre,
            fecha_nacimiento: fecha,
            ...(dto.afeccion !== undefined && { afeccion: dto.afeccion }),
          },
        });
        return { dispositivo, adultoMayor: adulto, created: false };
      }

      const adulto = await tx.adultoMayor.create({
        data: {
          id_usuario_propietario: userId,
          nombre,
          fecha_nacimiento: fecha,
          afeccion: dto.afeccion,
          id_dispositivo: dispositivo.id_dispositivo,
        },
      });
      return { dispositivo, adultoMayor: adulto, created: true };
    });

    let adultoMayor = result.adultoMayor;
    if (dto.foto_url !== undefined) {
      const foto_url = dto.foto_url
        ? await this.media.storeImage(dto.foto_url, `tatara/adultos/${adultoMayor.id_adulto}`)
        : null;
      adultoMayor = await this.prisma.adultoMayor.update({
        where: { id_adulto: adultoMayor.id_adulto },
        data: { foto_url },
      });
    }

    return {
      dispositivo: result.dispositivo,
      adultoMayor,
      mensaje: result.created ? 'Dispositivo vinculado exitosamente' : 'Dispositivo ya vinculado a tu cuenta',
    };
  }

  async obtenerDispositivosDeUsuario(userId: number, query?: string) {
    const adultIds = await this.access.visibleAdultIds(userId);
    const adultos = await this.prisma.adultoMayor.findMany({
      where: { id_adulto: { in: adultIds } },
      include: { dispositivo: true },
    });
    // Cada usuario ve pocos adultos, así que el filtro se aplica sobre esa lista ya acotada.
    const matches = nameMatcher(query);
    return adultos.filter((adulto) => matches(adulto.nombre)).map((adulto) => ({
      id_adulto: adulto.id_adulto,
      nombre: adulto.nombre,
      fecha_nacimiento: adulto.fecha_nacimiento,
      afeccion: adulto.afeccion,
      foto_url: adulto.foto_url,
      dispositivo: adulto.dispositivo,
      es_propietario: adulto.id_usuario_propietario === userId,
    }));
  }

  async updateAdultoMayor(userId: number, adultoId: number, dto: UpdateAdultoMayorDto) {
    await this.access.assertOwner(userId, adultoId);
    const adulto = await this.prisma.adultoMayor.update({
      where: { id_adulto: adultoId },
      data: {
        ...(dto.nombre && { nombre: dto.nombre }),
        ...(dto.fecha_nacimiento && { fecha_nacimiento: new Date(dto.fecha_nacimiento) }),
        ...(dto.afeccion !== undefined && { afeccion: dto.afeccion }),
        ...(dto.foto_url !== undefined && {
          foto_url: dto.foto_url ? await this.media.storeImage(dto.foto_url, `tatara/adultos/${adultoId}`) : null,
        }),
      },
      include: { dispositivo: true },
    });
    await this.prisma.auditoria.create({
      data: {
        id_usuario: userId,
        accion: 'EDITAR_ADULTO',
        entidad: 'adulto_mayor',
        id_entidad: String(adultoId),
      },
    });
    return adulto;
  }

  async handleEsp32Connection(dto: Esp32ConnectionDto) {
    this.updateDeviceHeartbeat(dto.deviceId);
    const existing = await this.prisma.dispositivo.findUnique({ where: { id_dispositivo: dto.deviceId } });
    const wasOnline = this.isRecentlyOnline(existing);
    if (existing) {
      await this.prisma.dispositivo.update({
        where: { id_dispositivo: dto.deviceId },
        data: { online_status: true, last_seen: new Date(), ultimo_ssid: dto.ssid },
      });
    }
    const linked = await this.prisma.adultoMayor.findUnique({
      where: { id_dispositivo: dto.deviceId },
      select: { id_adulto: true, nombre: true },
    });
    // Una pulsera aún sin vincular avisa solo a quien la está configurando por BLE,
    // para que la app pueda abrir el perfil del adulto mayor.
    const setupUserId = Number(dto.userId);
    const hasSetupUser = Number.isSafeInteger(setupUserId) && setupUserId > 0;
    if (linked && !wasOnline) {
      await this.announcePresence(dto.deviceId, linked.id_adulto, linked.nombre, true, {
        ssid: dto.ssid,
        ip: dto.ip,
        rssi: dto.rssi || 0,
      });
    } else if (hasSetupUser) {
      const caregivers = linked ? await this.access.caregiverIdsForAdult(linked.id_adulto) : [];
      if (!linked || caregivers.includes(setupUserId)) {
        this.emitSetupConnection(dto, setupUserId);
      }
    }
    return {
      success: true,
      deviceId: dto.deviceId,
      inDatabase: !!existing,
    };
  }

  async checkDeviceExistsForUser(userId: number, deviceId: string) {
    const dispositivo = await this.prisma.dispositivo.findUnique({
      where: { id_dispositivo: deviceId },
      include: { adulto: true },
    });
    if (!dispositivo) {
      return { exists: false, inDatabase: false, vinculado: false, message: 'Dispositivo no encontrado' };
    }
    const vinculado = !!dispositivo.adulto && (await this.access.canViewAdult(userId, dispositivo.adulto.id_adulto));
    return {
      exists: true,
      inDatabase: true,
      vinculado,
      dispositivoId: dispositivo.id_dispositivo,
      adultosMayores: dispositivo.adulto ? [{ id_adulto: dispositivo.adulto.id_adulto, nombre: dispositivo.adulto.nombre }] : [],
    };
  }

  async handleEsp32MaxData(dto: Esp32MaxDataDto) {
    this.updateDeviceHeartbeat(dto.deviceId);
    const dispositivo = await this.prisma.dispositivo.findUnique({
      where: { id_dispositivo: dto.deviceId },
      include: { adulto: true },
    });
    if (!dispositivo?.adulto) {
      return { success: false, message: 'Dispositivo no vinculado', deviceId: dto.deviceId };
    }

    const bpm = validPulse(dto.max_bpm);
    const avgBpm = validPulse(dto.max_avg_bpm);
    const pulso = avgBpm ?? bpm;
    const wasOnline = this.isRecentlyOnline(dispositivo);
    // Sin lectura válida la pulsera igual queda en línea y conserva su último pulso.
    await this.prisma.dispositivo.update({
      where: { id_dispositivo: dto.deviceId },
      data: { online_status: true, last_seen: new Date(), ...(pulso !== null && { ultimo_pulso: pulso }) },
    });
    if (!wasOnline) {
      await this.announcePresence(dto.deviceId, dispositivo.adulto.id_adulto, dispositivo.adulto.nombre, true);
    }

    const userIds = await this.access.caregiverIdsForAdult(dispositivo.adulto.id_adulto);
    for (const userId of userIds) {
      this.deviceEventsService.emitNotification({
        id_notificacion: 0,
        userId,
        tipo: 'BPM_UPDATE',
        usuario: dispositivo.adulto.nombre,
        fecha_hora: new Date().toISOString(),
        pulso,
      });
    }

    return { success: true, deviceId: dto.deviceId, bpm, avgBpm };
  }

  async handleEsp32MpuAlert(dto: Esp32MpuAlertDto) {
    await this.recordDeviceAlert(dto.deviceId, TipoAlerta.EMERGENCIA, dto.bpm);
    return { success: true, message: 'Alerta de emergencia procesada', deviceId: dto.deviceId };
  }

  async handleEsp32ButtonAlert(dto: Esp32ButtonAlertDto) {
    await this.recordDeviceAlert(dto.deviceId, TipoAlerta.AYUDA, dto.bpm);
    return { success: true, message: 'Alerta de ayuda procesada', deviceId: dto.deviceId };
  }

  private async recordDeviceAlert(deviceId: string, tipo: TipoAlerta, bpm: number) {
    this.updateDeviceHeartbeat(deviceId);
    const adulto = await this.prisma.adultoMayor.findUnique({ where: { id_dispositivo: deviceId } });
    if (!adulto) {
      throw new NotFoundException('Dispositivo no vinculado');
    }
    const pulso = validPulse(bpm);
    const dispositivo = await this.prisma.dispositivo.findUnique({ where: { id_dispositivo: deviceId } });
    const wasOnline = this.isRecentlyOnline(dispositivo);
    await this.prisma.dispositivo.update({
      where: { id_dispositivo: deviceId },
      data: { online_status: true, last_seen: new Date(), ...(pulso !== null && { ultimo_pulso: pulso }) },
    });
    if (!wasOnline) {
      await this.announcePresence(deviceId, adulto.id_adulto, adulto.nombre, true);
    }
    const mensaje = alertMessage(tipo, adulto.nombre);
    const alerta = await this.notifications.createDeviceAlert({ adultId: adulto.id_adulto, tipo, mensaje, pulso });

    const userIds = await this.access.caregiverIdsForAdult(adulto.id_adulto);
    for (const userId of userIds) {
      this.deviceEventsService.emitNotification({
        id_notificacion: alerta.id_alerta,
        userId,
        tipo,
        usuario: adulto.nombre,
        mensaje,
        fecha_hora: new Date().toISOString(),
        pulso,
      });
    }
  }

  private forgetDeviceRuntime(deviceId: string) {
    clearTimeout(this.deviceHeartbeats.get(deviceId));
    this.deviceHeartbeats.delete(deviceId);
    for (const key of this.setupNotices.keys()) {
      if (key.startsWith(`${deviceId}:`)) {
        this.setupNotices.delete(key);
      }
    }
  }
}
