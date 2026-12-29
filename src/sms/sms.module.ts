import { Module } from '@nestjs/common';
import { SmsService } from './sms.service';
import { PASSWORD_RESET_SENDER } from './password-reset-sender';

@Module({
  providers: [
    SmsService,
    { provide: PASSWORD_RESET_SENDER, useExisting: SmsService },
  ],
  exports: [PASSWORD_RESET_SENDER],
})
export class SmsModule {}
