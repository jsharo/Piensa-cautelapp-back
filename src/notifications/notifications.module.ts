import { Module } from '@nestjs/common';
import { NotificationsService } from './notifications.service';
import { NotificationsController } from './notifications.controller';
import { FirebaseModule } from '../firebase/firebase.module';
import { CareAccessModule } from '../access/care-access.module';
import { DeviceEventsModule } from '../device/device-events.module';

@Module({
  imports: [FirebaseModule, CareAccessModule, DeviceEventsModule],
  controllers: [NotificationsController],
  providers: [NotificationsService],
  exports: [NotificationsService],
})
export class NotificationsModule {}
