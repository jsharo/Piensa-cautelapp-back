import { Injectable, Logger } from '@nestjs/common';
import { BrevoClient, BrevoError } from '@getbrevo/brevo';
import { PasswordResetSender } from './password-reset-mailer';

function readEnv(name: string): string {
  return process.env[name]?.trim() ?? '';
}

@Injectable()
export class SmsService implements PasswordResetSender {
  private readonly logger = new Logger(SmsService.name);
  private readonly client: BrevoClient | null;
  private readonly sender: string;

  constructor() {
    const apiKey = readEnv('BREVO_API_KEY');
    this.sender = (readEnv('BREVO_SMS_SENDER') || 'Tatara').slice(0, 11);
    this.client = apiKey
      ? new BrevoClient({
          apiKey,
          maxRetries: 1,
          timeoutInSeconds: 15,
          logging: { silent: true },
        })
      : null;

    if (this.canSend()) {
      this.logger.log('SMS de Brevo configurado');
    } else {
      this.logger.warn('SMS no configurado: define BREVO_API_KEY');
    }
  }

  canSend(): boolean {
    return Boolean(this.client && this.sender);
  }

  async sendPasswordResetCode(phone: string, code: string): Promise<boolean> {
    if (!this.client || !this.canSend()) {
      this.logger.error('No se envió el SMS de recuperación: Brevo no está configurado');
      return false;
    }

    try {
      await this.client.transactionalSms.sendTransacSms({
        sender: this.sender,
        recipient: phone,
        content: `Tatara: tu codigo de recuperacion es ${code}. Expira en 15 minutos.`,
        type: 'transactional',
      });
      this.logger.log('SMS de recuperación enviado');
      return true;
    } catch (error: unknown) {
      const status = error instanceof BrevoError ? error.statusCode : undefined;
      this.logger.error(
        status === undefined
          ? 'No se pudo enviar el SMS de recuperación'
          : `No se pudo enviar el SMS de recuperación (HTTP ${status})`,
      );
      return false;
    }
  }
}
