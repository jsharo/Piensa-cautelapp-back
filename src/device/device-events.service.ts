import { Injectable } from '@nestjs/common';
import { Subject } from 'rxjs';

export interface DeviceConnectionEvent {
  deviceId: string;
  userId: number;
  ssid: string;
  ip?: string;
  rssi: number;
  status: string;
}

export interface NotificationEvent {
  id_notificacion: number;
  userId: number;
  tipo: string;
  usuario: string;
  mensaje?: string;
  fecha_hora: string;
  pulso?: number | null;
  estado?: string;
  estado_paciente?: string | null;
  pantalla_completa?: boolean;
  id_usuario_dueno?: number | null;
  atendido_por_nombre?: string;
  atendido_por_usuario?: string;
}

@Injectable()
export class DeviceEventsService {
  private deviceConnectionSubject = new Subject<DeviceConnectionEvent>();
  private notificationSubject = new Subject<NotificationEvent>();

  public deviceConnection$ = this.deviceConnectionSubject.asObservable();
  public notification$ = this.notificationSubject.asObservable();

  emitDeviceConnection(event: DeviceConnectionEvent) {
    this.deviceConnectionSubject.next(event);
  }

  emitNotification(event: NotificationEvent) {
    this.notificationSubject.next(event);
  }

  emitDeviceDisconnection(deviceId: string, userIds: number[]) {
    userIds.forEach((userId) => {
      this.deviceConnectionSubject.next({
        deviceId,
        userId,
        ssid: '',
        rssi: 0,
        status: 'disconnected',
      });
    });
  }
}
