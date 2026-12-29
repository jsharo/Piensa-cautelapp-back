import { Module } from '@nestjs/common';
import { EmailService } from './email.service';
import { SmsService } from './sms.service';
import { PASSWORD_RESET_SENDER } from './password-reset-mailer';

@Module({
  providers: [
    EmailService,
    SmsService,
    { provide: PASSWORD_RESET_SENDER, useExisting: SmsService },
  ],
  exports: [PASSWORD_RESET_SENDER, EmailService],
})
export class EmailModule {}
