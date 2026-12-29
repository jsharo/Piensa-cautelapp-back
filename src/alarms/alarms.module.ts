import { Module } from '@nestjs/common';
import { AlarmsService } from './alarms.service';
import { AlarmsController } from './alarms.controller';
import { AuthModule } from '../auth/auth.module';

@Module({
    imports: [AuthModule],
    controllers: [AlarmsController],
    providers: [AlarmsService],
    exports: [AlarmsService],
})
export class AlarmsModule { }
