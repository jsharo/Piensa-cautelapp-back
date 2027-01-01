import { Module } from '@nestjs/common';
import { NotificationsService } from './notifications.service';
import { NotificationsController } from './notifications.controller';
import { FirebaseModule } from '../firebase/firebase.module';
import { CareAccessModule } from '../access/care-access.module';
import { DeviceEventsModule } from '../device/device-events.module';
import { AlertPreferenceModule } from '../alert-preference/alert-preference.module';

@Module({
  imports: [FirebaseModule, CareAccessModule, DeviceEventsModule, AlertPreferenceModule],
  controllers: [NotificationsController],
  providers: [NotificationsService],
  exports: [NotificationsService],
})
export class NotificationsModule {}
