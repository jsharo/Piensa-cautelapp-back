import { Body, Controller, Get, Param, Patch, Put, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt.guard';
import { AlertPreferenceService } from './alert-preference.service';
import { UpdateAlertPreferenceDto } from './dto/update-alert-preference.dto';

@Controller('device')
export class AlertPreferenceController {
  constructor(private readonly preferences: AlertPreferenceService) {}

  @UseGuards(JwtAuthGuard)
  @Get(':deviceId/alert-preference')
  getPreference(
    @Req() req: { user: { id_usuario: number } },
    @Param('deviceId') deviceId: string,
  ) {
    return this.preferences.getPreference(req.user.id_usuario, deviceId);
  }

  @UseGuards(JwtAuthGuard)
  @Patch(':deviceId/alert-preference')
  patchPreference(
    @Req() req: { user: { id_usuario: number } },
    @Param('deviceId') deviceId: string,
    @Body() dto: UpdateAlertPreferenceDto,
  ) {
    return this.preferences.updatePreference(req.user.id_usuario, deviceId, dto.alertMode);
  }

  @UseGuards(JwtAuthGuard)
  @Put(':deviceId/alert-preference')
  putPreference(
    @Req() req: { user: { id_usuario: number } },
    @Param('deviceId') deviceId: string,
    @Body() dto: UpdateAlertPreferenceDto,
  ) {
    return this.preferences.updatePreference(req.user.id_usuario, deviceId, dto.alertMode);
  }
}
