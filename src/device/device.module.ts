import { Module } from '@nestjs/common';
import { DeviceService } from './device.service';
import { DeviceController } from './device.controller';
import { DeviceEventsService } from './device-events.service';
import { AuthModule } from '../auth/auth.module';
import { CareAccessModule } from '../access/care-access.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { MediaModule } from '../media/media.module';

@Module({
  imports: [AuthModule, CareAccessModule, NotificationsModule, MediaModule],
  controllers: [DeviceController],
  providers: [DeviceService, DeviceEventsService],
  exports: [DeviceEventsService],
})
export class DeviceModule {}
