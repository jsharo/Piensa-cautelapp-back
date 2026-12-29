import { Module } from '@nestjs/common';
import { SharedGroupService } from './shared-group.service';
import { SharedGroupController } from './shared-group.controller';
import { PrismaService } from '../prisma/prisma.service';
import { CareAccessModule } from '../access/care-access.module';

@Module({
  imports: [CareAccessModule],
  controllers: [SharedGroupController],
  providers: [SharedGroupService, PrismaService],
  exports: [SharedGroupService],
})
export class SharedGroupModule {}
