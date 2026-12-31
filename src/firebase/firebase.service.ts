import { Injectable, OnModuleInit } from '@nestjs/common';
import * as admin from 'firebase-admin';
import * as path from 'path';
import * as fs from 'fs';

export interface FcmSendOptions {
  dataOnly?: boolean;
  ttlMs?: number;
}

@Injectable()
export class FirebaseService implements OnModuleInit {
  private initialized = false;

  onModuleInit() {
    this.initializeFirebase();
  }

  private initializeFirebase() {
    if (this.initialized) {
      return;
    }

    try {
      let serviceAccount: any;

      // Opción 1: Usar variable de entorno FIREBASE_SERVICE_ACCOUNT (para producción)
      if (process.env.FIREBASE_SERVICE_ACCOUNT) {
        try {
          serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
          console.log('✅ Credenciales de Firebase cargadas desde variable de entorno');
        } catch (parseError) {
          console.error('❌ Error parseando FIREBASE_SERVICE_ACCOUNT:', parseError);
          return;
        }
      }
      // Opción 2: Usar archivo local firebase-adminsdk-key.json (para desarrollo)
      else {
        const serviceAccountPath = path.join(process.cwd(), 'firebase-adminsdk-key.json');

        if (!fs.existsSync(serviceAccountPath)) {
          console.warn('⚠️ Firebase no configurado: No se encontró FIREBASE_SERVICE_ACCOUNT ni firebase-adminsdk-key.json');
          console.warn('   Para desarrollo: Descarga firebase-adminsdk-key.json desde Firebase Console');
          console.warn('   Para producción: Configura la variable de entorno FIREBASE_SERVICE_ACCOUNT en Render');
          return;
        }

        serviceAccount = require(serviceAccountPath);
        console.log('✅ Credenciales de Firebase cargadas desde archivo local');
      }

      admin.initializeApp({
        credential: admin.credential.cert(serviceAccount),
      });

      this.initialized = true;
      console.log('✅ Firebase Admin SDK inicializado correctamente');
    } catch (error: any) {
      console.error('❌ Error inicializando Firebase Admin SDK:', error);
      console.warn('   FCM no estará disponible');
    }
  }

  /**
   * Envía notificaciones a múltiples dispositivos.
   * dataOnly omite el bloque notification para que Android entregue el callback en segundo plano o con la app cerrada.
   */
  async sendMulticastNotification(
    fcmTokens: string[],
    title: string,
    body: string,
    data?: Record<string, string>,
    options?: FcmSendOptions,
  ): Promise<admin.messaging.BatchResponse | null> {
    if (!this.initialized) {
      console.warn('Firebase no está inicializado. No se puede enviar notificación.');
      return null;
    }

    if (!fcmTokens || fcmTokens.length === 0) {
      console.warn('No hay tokens FCM para enviar notificaciones');
      return null;
    }

    try {
      const payload = this.stringifyData({
        ...(data || {}),
        title,
        body,
      });
      const message: admin.messaging.MulticastMessage = {
        data: payload,
        tokens: fcmTokens,
        android: {
          priority: 'high',
          ...(options?.ttlMs != null ? { ttl: options.ttlMs } : {}),
          ...(options?.dataOnly
            ? {}
            : {
                notification: {
                  sound: 'notification_sound',
                  channelId: 'cautelapp_notifications',
                  priority: 'max' as const,
                  defaultSound: true,
                  defaultVibrateTimings: true,
                },
              }),
        },
      };
      if (!options?.dataOnly) {
        message.notification = { title, body };
      }

      const response = await admin.messaging().sendEachForMulticast(message);
      console.log(`✅ Notificaciones FCM enviadas: ${response.successCount}/${fcmTokens.length}`);

      if (response.failureCount > 0) {
        console.warn(`⚠️ ${response.failureCount} notificaciones fallaron`);
        response.responses.forEach((resp, idx) => {
          if (!resp.success) {
            console.warn(`  Token ${idx}: ${resp.error?.message}`);
          }
        });
      }

      return response;
    } catch (error: any) {
      console.error('❌ Error enviando notificaciones FCM multicast:', error);
      throw error;
    }
  }

  private stringifyData(data: Record<string, string>): Record<string, string> {
    return Object.fromEntries(Object.entries(data).map(([key, value]) => [key, String(value ?? '')]));
  }
}
