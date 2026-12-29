import { Module } from '@nestjs/common';
import { DeviceService } from './device.service';
import { DeviceController } from './device.controller';
import { DeviceEventsModule } from './device-events.module';
import { AuthModule } from '../auth/auth.module';
import { CareAccessModule } from '../access/care-access.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { MediaModule } from '../media/media.module';

@Module({
  imports: [AuthModule, CareAccessModule, NotificationsModule, MediaModule, DeviceEventsModule],
  controllers: [DeviceController],
  providers: [DeviceService],
  exports: [DeviceEventsModule],
})
export class DeviceModule {}
