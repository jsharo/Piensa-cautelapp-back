import { Module } from '@nestjs/common';
import { DeviceEventsService } from './device-events.service';

@Module({
  providers: [DeviceEventsService],
  exports: [DeviceEventsService],
})
export class DeviceEventsModule {}
