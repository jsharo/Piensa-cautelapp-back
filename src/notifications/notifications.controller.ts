import { Body, Controller, Get, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { NotificationsService } from './notifications.service';
import { CreateNotificationDto } from './dto/create-notification.dto';
import { ESP32WebhookDto } from './dto/esp32-webhook.dto';
import { FinalizeAlertDto } from './dto/finalize-alert.dto';
import { JwtAuthGuard } from '../auth/jwt.guard';

function searchQuery(q?: string, adultoNombre?: string): string | undefined {
  const value = typeof q === 'string' && q.trim() ? q : adultoNombre;
  return typeof value === 'string' ? value : undefined;
}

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
    @Query('desde') desde?: string,
    @Query('hasta') hasta?: string,
    @Query('tipo') tipo?: string,
    @Query('q') q?: string,
    @Query('adultoNombre') adultoNombre?: string,
  ) {
    return this.notificationsService.findByUser(req.user.id_usuario, {
      desde,
      hasta,
      tipo,
      q: searchQuery(q, adultoNombre),
    });
  }

  @UseGuards(JwtAuthGuard)
  @Get('calendar')
  calendar(
    @Req() req: { user: { id_usuario: number } },
    @Query('anio') anio?: string,
    @Query('mes') mes?: string,
    @Query('q') q?: string,
    @Query('adultoNombre') adultoNombre?: string,
  ) {
    return this.notificationsService.calendarDays(
      req.user.id_usuario,
      Number(anio),
      Number(mes),
      searchQuery(q, adultoNombre),
    );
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
    @Body() dto: FinalizeAlertDto,
  ) {
    return this.notificationsService.finalize(req.user.id_usuario, +id, dto.estado_paciente);
  }
}
