import { Injectable, Logger } from '@nestjs/common';

@Injectable()
export class AlarmsService {
  private readonly logger = new Logger(AlarmsService.name);

  async triggerAlarm(alarmData: any) {
    const receivedAt = new Date().toISOString();
    this.logger.log(`Alarma disparada: ${alarmData.label} a las ${alarmData.time} (ID: ${alarmData.id})`);
    this.logger.log(`Dispositivo: ${alarmData.deviceId || 'N/A'}`);

    return {
      status: 'success',
      message: 'Alarma registrada en el servidor',
      logId: receivedAt
    };
  }

  async snoozeAlarm(data: any) {
    this.logger.log(`Alarma pospuesta: ${data.alarmId} por ${data.minutes} minutos`);
    return { status: 'success', message: 'Pospuesto registrado' };
  }

  async dismissAlarm(data: any) {
    this.logger.log(`Alarma cancelada: ${data.alarmId}`);
    return { status: 'success', message: 'Cancelación registrada' };
  }
}
