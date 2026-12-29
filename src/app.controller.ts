import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Req, UseGuards } from '@nestjs/common';
import { AppService } from './app.service';
import { PrismaService } from './prisma/prisma.service';
import { JwtAuthGuard } from './auth/jwt.guard';
import { CareAccessService } from './access/care-access.service';

@Controller()
export class AppController {
  constructor(
    private readonly appService: AppService,
    private readonly prisma: PrismaService,
    private readonly access: CareAccessService,
  ) {}

  @Get()
  getHello(): string {
    return this.appService.getHello();
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  async receiveDeviceOnline(@Body() body: { deviceId: string }) {
    const { deviceId } = body;
    try {
      await this.prisma.dispositivo.upsert({
        where: { id_dispositivo: deviceId },
        update: {
          online_status: true,
          last_seen: new Date(),
        },
        create: {
          id_dispositivo: deviceId,
          online_status: true,
          last_seen: new Date(),
        },
      });
      return { status: 'ok', deviceId, online: true };
    } catch (error) {
      console.error(`[ESP32] Error actualizando dispositivo ${deviceId}:`, error);
      return { status: 'error', message: 'Error updating device status' };
    }
  }

  @UseGuards(JwtAuthGuard)
  @Get('devices/status')
  async getDevicesStatus(@Req() req: { user: { id_usuario: number } }) {
    try {
      const adultIds = await this.access.visibleAdultIds(req.user.id_usuario);
      const devices = await this.prisma.dispositivo.findMany({
        where: { adulto: { id_adulto: { in: adultIds } } },
        select: {
          id_dispositivo: true,
          online_status: true,
          last_seen: true,
          adulto: {
            select: {
              id_adulto: true,
              nombre: true,
            },
          },
        },
      });

      const TIMEOUT_MS = 30 * 1000;
      const now = new Date();

      return {
        status: 'ok',
        devices: devices.map((device) => {
          const lastSeenTime = device.last_seen ? new Date(device.last_seen).getTime() : 0;
          const timeSinceLastSeen = now.getTime() - lastSeenTime;
          const isOnline = device.online_status && timeSinceLastSeen < TIMEOUT_MS;

          return {
            id_dispositivo: device.id_dispositivo,
            isOnline,
            lastSeen: device.last_seen,
            adultos: device.adulto ? [device.adulto] : [],
          };
        }),
      };
    } catch (error) {
      console.error('[DEVICES] Error obteniendo estado de dispositivos:', error);
      return { status: 'error', message: 'Error fetching devices status' };
    }
  }

  @UseGuards(JwtAuthGuard)
  @Get('devices/:deviceId/status')
  async getDeviceStatus(
    @Req() req: { user: { id_usuario: number } },
    @Param('deviceId') deviceId: string,
  ) {
    try {
      const device = await this.prisma.dispositivo.findUnique({
        where: { id_dispositivo: deviceId },
        select: {
          id_dispositivo: true,
          online_status: true,
          last_seen: true,
          adulto: {
            select: {
              id_adulto: true,
              nombre: true,
            },
          },
        },
      });

      if (!device) {
        return { status: 'error', message: 'Device not found' };
      }
      if (device.adulto) {
        await this.access.assertCanViewAdult(req.user.id_usuario, device.adulto.id_adulto);
      }

      const TIMEOUT_MS = 30 * 1000;
      const now = new Date();
      const lastSeenTime = device.last_seen ? new Date(device.last_seen).getTime() : 0;
      const timeSinceLastSeen = now.getTime() - lastSeenTime;
      const isOnline = device.online_status && timeSinceLastSeen < TIMEOUT_MS;

      return {
        status: 'ok',
        device: {
          id_dispositivo: device.id_dispositivo,
          isOnline,
          lastSeen: device.last_seen,
          adultos: device.adulto ? [device.adulto] : [],
        },
      };
    } catch (error) {
      console.error(`[DEVICE] Error obteniendo estado del dispositivo ${deviceId}:`, error);
      return { status: 'error', message: 'Error fetching device status' };
    }
  }
}
