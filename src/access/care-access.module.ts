import { Module } from '@nestjs/common';
import { CareAccessService } from './care-access.service';

@Module({
  providers: [CareAccessService],
  exports: [CareAccessService],
})
export class CareAccessModule {}
