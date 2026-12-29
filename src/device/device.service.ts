import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { TipoAlerta } from '@prisma/client';
import { CreateDeviceDto } from './dto/create-device.dto';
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
import { CloudinaryService } from '../media/cloudinary.service';

@Injectable()
export class DeviceService {
  private connectedDevices = new Map<string, { deviceId: string; ssid: string; ip: string; rssi?: number; userId?: string }>();
  private deviceHeartbeats = new Map<string, { lastSeen: Date; deviceId: string; timeoutId?: NodeJS.Timeout }>();
  private readonly DISCONNECT_TIMEOUT_MS = 10000;

  constructor(
    private prisma: PrismaService,
    private deviceEventsService: DeviceEventsService,
    private access: CareAccessService,
    private notifications: NotificationsService,
    private media: CloudinaryService,
  ) {}

  private updateDeviceHeartbeat(deviceId: string) {
    const existing = this.deviceHeartbeats.get(deviceId);
    if (existing?.timeoutId) {
      clearTimeout(existing.timeoutId);
    }
    const timeoutId = setTimeout(() => {
      void this.handleDeviceTimeout(deviceId);
    }, this.DISCONNECT_TIMEOUT_MS);
    this.deviceHeartbeats.set(deviceId, { lastSeen: new Date(), deviceId, timeoutId });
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
    await this.prisma.dispositivo.update({
      where: { id_dispositivo: deviceId },
      data: { online_status: false, last_seen: new Date() },
    });
    if (dispositivo.adulto) {
      const userIds = await this.access.caregiverIdsForAdult(dispositivo.adulto.id_adulto);
      if (userIds.length > 0) {
        this.deviceEventsService.emitDeviceDisconnection(deviceId, userIds);
      }
    }
    this.deviceHeartbeats.delete(deviceId);
  }

  async create(dto: CreateDeviceDto) {
    const exists = await this.prisma.dispositivo.findUnique({ where: { id_dispositivo: dto.id_dispositivo } });
    if (exists) throw new ConflictException('Dispositivo con ese ID ya está registrado');
    return this.prisma.dispositivo.create({ data: { id_dispositivo: dto.id_dispositivo } });
  }

  async findAll() {
    return this.prisma.dispositivo.findMany();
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
    await this.access.assertOwner(userId, adultoId);
    const adulto = await this.prisma.adultoMayor.findUnique({ where: { id_adulto: adultoId } });
    if (!adulto) throw new NotFoundException('Adulto no encontrado');

    const afectados = await this.access.caregiverIdsForAdult(adultoId);
    await this.prisma.$transaction(async (tx) => {
      await tx.alerta.deleteMany({ where: { id_adulto: adultoId } });
      await tx.grupoDispositivo.deleteMany({ where: { id_adulto: adultoId } });
      await tx.adultoMayor.delete({ where: { id_adulto: adultoId } });
      await tx.dispositivo.delete({ where: { id_dispositivo: adulto.id_dispositivo } });
      await tx.auditoria.create({
        data: {
          id_usuario: userId,
          accion: 'DEJAR_DE_MONITOREAR',
          entidad: 'adulto_mayor',
          id_entidad: String(adultoId),
        },
      });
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

  async obtenerDispositivosDeUsuario(userId: number) {
    const adultIds = await this.access.visibleAdultIds(userId);
    const adultos = await this.prisma.adultoMayor.findMany({
      where: { id_adulto: { in: adultIds } },
      include: { dispositivo: true },
    });
    return adultos.map((adulto) => ({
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
    if (existing) {
      await this.prisma.dispositivo.update({
        where: { id_dispositivo: dto.deviceId },
        data: { online_status: true, last_seen: new Date(), ultimo_ssid: dto.ssid },
      });
    }
    this.connectedDevices.set(dto.deviceId, {
      deviceId: dto.deviceId,
      ssid: dto.ssid,
      ip: dto.ip,
      rssi: dto.rssi,
      userId: dto.userId,
    });
    const linked = await this.prisma.adultoMayor.findUnique({
      where: { id_dispositivo: dto.deviceId },
      select: { id_adulto: true },
    });
    if (linked) {
      const userIds = await this.access.caregiverIdsForAdult(linked.id_adulto);
      for (const userId of userIds) {
        this.deviceEventsService.emitDeviceConnection({
          deviceId: dto.deviceId,
          userId,
          ssid: dto.ssid,
          ip: dto.ip,
          rssi: dto.rssi || 0,
          status: 'connected',
        });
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

  async checkDeviceConnectionStatus(deviceName: string) {
    const memory = this.connectedDevices.get(deviceName);
    if (memory) {
      return { connected: true, ...memory, source: 'memory' };
    }
    const dispositivo = await this.prisma.dispositivo.findUnique({ where: { id_dispositivo: deviceName } });
    if (dispositivo) {
      return {
        connected: dispositivo.online_status,
        deviceId: dispositivo.id_dispositivo,
        online_status: dispositivo.online_status,
        last_seen: dispositivo.last_seen,
        source: 'database',
      };
    }
    return { connected: false, message: 'Dispositivo no conectado aún' };
  }

  clearDeviceConnectionStatus(deviceName: string) {
    return { success: this.connectedDevices.delete(deviceName) };
  }

  getConnectedDevicesDebug() {
    return {
      success: true,
      count: this.connectedDevices.size,
      devices: Array.from(this.connectedDevices.values()),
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

    await this.prisma.dispositivo.update({
      where: { id_dispositivo: dto.deviceId },
      data: {
        online_status: true,
        last_seen: new Date(),
        ultimo_pulso: dto.max_avg_bpm || dto.max_bpm,
      },
    });

    const userIds = await this.access.caregiverIdsForAdult(dispositivo.adulto.id_adulto);
    for (const userId of userIds) {
      this.deviceEventsService.emitNotification({
        id_notificacion: 0,
        userId,
        tipo: 'BPM_UPDATE',
        usuario: dispositivo.adulto.nombre,
        fecha_hora: new Date().toISOString(),
        pulso: dto.max_avg_bpm,
      });
    }

    return { success: true, deviceId: dto.deviceId, bpm: dto.max_bpm, avgBpm: dto.max_avg_bpm };
  }

  async handleEsp32MpuAlert(dto: Esp32MpuAlertDto) {
    this.updateDeviceHeartbeat(dto.deviceId);
    const adulto = await this.requireLinkedAdult(dto.deviceId);
    await this.prisma.dispositivo.update({
      where: { id_dispositivo: dto.deviceId },
      data: { online_status: true, last_seen: new Date(), ultimo_pulso: dto.bpm },
    });
    const alerta = await this.notifications.createDeviceAlert({
      adultId: adulto.id_adulto,
      tipo: TipoAlerta.EMERGENCIA,
      mensaje: `${adulto.nombre} se ha caído.`,
      pulso: dto.bpm,
    });
    await this.emitAlert(adulto.id_adulto, adulto.nombre, alerta.id_alerta, 'EMERGENCIA', alerta.mensaje || '', dto.bpm);
    return { success: true, message: 'Alerta de emergencia procesada', deviceId: dto.deviceId };
  }

  async handleEsp32ButtonAlert(dto: Esp32ButtonAlertDto) {
    this.updateDeviceHeartbeat(dto.deviceId);
    const adulto = await this.requireLinkedAdult(dto.deviceId);
    await this.prisma.dispositivo.update({
      where: { id_dispositivo: dto.deviceId },
      data: { online_status: true, last_seen: new Date(), ultimo_pulso: dto.bpm },
    });
    const alerta = await this.notifications.createDeviceAlert({
      adultId: adulto.id_adulto,
      tipo: TipoAlerta.AYUDA,
      mensaje: `${adulto.nombre} necesita ayuda.`,
      pulso: dto.bpm,
    });
    await this.emitAlert(adulto.id_adulto, adulto.nombre, alerta.id_alerta, 'AYUDA', alerta.mensaje || '', dto.bpm);
    return { success: true, message: 'Alerta de ayuda procesada', deviceId: dto.deviceId };
  }

  private async requireLinkedAdult(deviceId: string) {
    const adulto = await this.prisma.adultoMayor.findUnique({ where: { id_dispositivo: deviceId } });
    if (!adulto) {
      throw new NotFoundException('Dispositivo no vinculado');
    }
    return adulto;
  }

  private async emitAlert(adultId: number, nombre: string, alertId: number, tipo: string, mensaje: string, pulso?: number) {
    const userIds = await this.access.caregiverIdsForAdult(adultId);
    for (const userId of userIds) {
      this.deviceEventsService.emitNotification({
        id_notificacion: alertId,
        userId,
        tipo,
        usuario: nombre,
        mensaje,
        fecha_hora: new Date().toISOString(),
        pulso,
      });
    }
  }

  private forgetDeviceRuntime(deviceId: string) {
    const beat = this.deviceHeartbeats.get(deviceId);
    if (beat?.timeoutId) clearTimeout(beat.timeoutId);
    this.deviceHeartbeats.delete(deviceId);
    this.connectedDevices.delete(deviceId);
  }
}
