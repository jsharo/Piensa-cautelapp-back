import { Body, Controller, Get, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { NotificationsService } from './notifications.service';
import { CreateNotificationDto } from './dto/create-notification.dto';
import { ESP32WebhookDto } from './dto/esp32-webhook.dto';
import { JwtAuthGuard } from '../auth/jwt.guard';

@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  @Post('webhook/esp32')
  receiveESP32(@Body() dto: ESP32WebhookDto) {
    return this.notificationsService.processESP32Webhook(dto);
  }

  @UseGuards(JwtAuthGuard)
  @Post()
  create(
    @Req() req: { user: { id_usuario: number } },
    @Body() createNotificationDto: CreateNotificationDto,
  ) {
    return this.notificationsService.create(req.user.id_usuario, createNotificationDto);
  }

  @UseGuards(JwtAuthGuard)
  @Get('user/:userId')
  findByUser(
    @Req() req: { user: { id_usuario: number } },
    @Param('userId') userId: string,
    @Query('desde') desde?: string,
    @Query('hasta') hasta?: string,
    @Query('tipo') tipo?: string,
  ) {
    const callerId = req.user.id_usuario;
    if (Number(userId) !== callerId) {
      return this.notificationsService.findByUser(callerId, { desde, hasta, tipo });
    }
    return this.notificationsService.findByUser(callerId, { desde, hasta, tipo });
  }

  @UseGuards(JwtAuthGuard)
  @Get('calendar')
  calendar(
    @Req() req: { user: { id_usuario: number } },
    @Query('anio') anio?: string,
    @Query('mes') mes?: string,
  ) {
    return this.notificationsService.calendarDays(req.user.id_usuario, Number(anio), Number(mes));
  }

  @UseGuards(JwtAuthGuard)
  @Get(':id')
  findOne(@Req() req: { user: { id_usuario: number } }, @Param('id') id: string) {
    return this.notificationsService.findOneForUser(req.user.id_usuario, +id);
  }

  @UseGuards(JwtAuthGuard)
  @Patch(':id/attend')
  attend(@Req() req: { user: { id_usuario: number } }, @Param('id') id: string) {
    return this.notificationsService.attend(req.user.id_usuario, +id);
  }

  @UseGuards(JwtAuthGuard)
  @Patch(':id/finalize')
  finalize(
    @Req() req: { user: { id_usuario: number } },
    @Param('id') id: string,
    @Body() body: { estado_paciente?: string },
  ) {
    return this.notificationsService.finalize(req.user.id_usuario, +id, body?.estado_paciente);
  }
}
