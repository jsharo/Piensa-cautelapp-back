import { Module } from '@nestjs/common';
import { CareAccessModule } from '../access/care-access.module';
import { AuthModule } from '../auth/auth.module';
import { AlertPreferenceController } from './alert-preference.controller';
import { AlertPreferenceService } from './alert-preference.service';

@Module({
  imports: [AuthModule, CareAccessModule],
  controllers: [AlertPreferenceController],
  providers: [AlertPreferenceService],
  exports: [AlertPreferenceService],
})
export class AlertPreferenceModule {}
