import { Controller, Get, Post, Body, Patch, Param, Delete, Req, UseGuards, Sse, MessageEvent, Query } from '@nestjs/common';
import { DeviceService } from './device.service';
import { UpdateDeviceDto } from './dto/update-device.dto';
import { ListDevicesQueryDto } from './dto/list-devices-query.dto';
import { VincularDispositivoDto } from './dto/vincular-dispositivo.dto';
import { UpdateAdultoMayorDto } from './dto/update-adulto-mayor.dto';
import { Esp32ConnectionDto } from './dto/esp32-connection.dto';
import { Esp32MaxDataDto } from './dto/esp32-max-data.dto';
import { Esp32MpuAlertDto } from './dto/esp32-mpu-alert.dto';
import { Esp32ButtonAlertDto } from './dto/esp32-button-alert.dto';
import { JwtAuthGuard } from '../auth/jwt.guard';
import { SseJwtAuthGuard } from '../auth/sse-jwt.guard';
import { DeviceEventsService } from './device-events.service';
import { Observable, map, filter } from 'rxjs';

@Controller('device')
export class DeviceController {
  constructor(
    private readonly deviceService: DeviceService,
    private readonly deviceEventsService: DeviceEventsService,
  ) {}

  @UseGuards(JwtAuthGuard)
  @Post('vincular')
  async vincularDispositivo(@Req() req: any, @Body() dto: VincularDispositivoDto) {
    const userId = req.user.id_usuario;
    return this.deviceService.vincularDispositivoAUsuario(userId, dto);
  }

  @UseGuards(JwtAuthGuard)
  @Get('mis-dispositivos')
  obtenerMisDispositivos(@Req() req: any, @Query() query: ListDevicesQueryDto) {
    return this.deviceService.obtenerDispositivosDeUsuario(req.user.id_usuario, query.q);
  }

  @UseGuards(JwtAuthGuard)
  @Patch('adulto-mayor/:id')
  actualizarAdultoMayor(
    @Req() req: any,
    @Param('id') id: string,
    @Body() dto: UpdateAdultoMayorDto,
  ) {
    return this.deviceService.updateAdultoMayor(req.user.id_usuario, +id, dto);
  }

  @Post('esp32/connection')
  handleEsp32Connection(@Body() dto: Esp32ConnectionDto) {
    return this.deviceService.handleEsp32Connection(dto);
  }

  @Get('esp32/status')
  checkDeviceStatus(@Query('device') deviceName: string) {
    if (!deviceName) {
      return { error: 'Parámetro "device" requerido' };
    }
    return this.deviceService.checkDeviceConnectionStatus(deviceName);
  }

  @UseGuards(JwtAuthGuard)
  @Get('check-exists/:macAddress')
  async checkDeviceExists(@Req() req: any, @Param('macAddress') macAddress: string) {
    return this.deviceService.checkDeviceExistsForUser(req.user.id_usuario, macAddress);
  }

  @Post('esp32/sensor-data/max')
  handleEsp32MaxData(@Body() dto: Esp32MaxDataDto) {
    return this.deviceService.handleEsp32MaxData(dto);
  }

  @Post('esp32/sensor-data/mpu-alert')
  handleEsp32MpuAlert(@Body() dto: Esp32MpuAlertDto) {
    return this.deviceService.handleEsp32MpuAlert(dto);
  }

  @Post('esp32/sensor-data/button-alert')
  handleEsp32ButtonAlert(@Body() dto: Esp32ButtonAlertDto) {
    return this.deviceService.handleEsp32ButtonAlert(dto);
  }

  @UseGuards(SseJwtAuthGuard)
  @Sse('events/connection')
  deviceConnectionEvents(@Req() req: any): Observable<MessageEvent> {
    const userId = req.user.id_usuario;
    return this.deviceEventsService.deviceConnection$.pipe(
      filter((event) => event.userId === userId),
      map((event) => ({ data: event } as MessageEvent)),
    );
  }

  @UseGuards(SseJwtAuthGuard)
  @Sse('events/notifications')
  notificationEvents(@Req() req: any): Observable<MessageEvent> {
    const userId = req.user.id_usuario;
    return this.deviceEventsService.notification$.pipe(
      filter((event) => event.userId === userId),
      map((event) => ({ data: event } as MessageEvent)),
    );
  }

  @UseGuards(JwtAuthGuard)
  @Get('debug/connected-devices')
  getConnectedDevices() {
    return this.deviceService.getConnectedDevicesDebug();
  }

  @UseGuards(JwtAuthGuard)
  @Post('stop-monitoring/:adultoId')
  stopMonitoring(@Req() req: any, @Param('adultoId') adultoId: string) {
    return this.deviceService.stopMonitoringDevice(req.user.id_usuario, +adultoId);
  }

  @UseGuards(JwtAuthGuard)
  @Get()
  findAll(@Req() req: any, @Query() query: ListDevicesQueryDto) {
    return this.deviceService.obtenerDispositivosDeUsuario(req.user.id_usuario, query.q);
  }

  @UseGuards(JwtAuthGuard)
  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.deviceService.findOne(id);
  }

  @UseGuards(JwtAuthGuard)
  @Patch(':id')
  update(@Param('id') id: string, @Body() updateDeviceDto: UpdateDeviceDto) {
    return this.deviceService.update(id, updateDeviceDto);
  }

  @UseGuards(JwtAuthGuard)
  // A diferencia de GET y PATCH, aquí :id es el id_adulto.
  @Delete(':id')
  remove(@Req() req: any, @Param('id') id: string) {
    return this.deviceService.stopMonitoringDevice(req.user.id_usuario, +id);
  }
}
