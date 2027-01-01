import { Module } from '@nestjs/common';
import { PrismaModule } from './prisma/prisma.module';
import { PrismaService } from './prisma/prisma.service';
import { AuthModule } from './auth/auth.module';
import { UserModule } from './user/user.module';
import { NotificationsModule } from './notifications/notifications.module';
import { FirebaseModule } from './firebase/firebase.module';
import { CareAccessModule } from './access/care-access.module';

import { AppController } from './app.controller';
import { AppService } from './app.service';
import { DeviceModule } from './device/device.module';
import { AlarmsModule } from './alarms/alarms.module';
import { SharedGroupModule } from './shared-group/shared-group.module';
import { AlertPreferenceModule } from './alert-preference/alert-preference.module';

@Module({
  imports: [PrismaModule, AuthModule, UserModule, NotificationsModule, FirebaseModule, DeviceModule, AlarmsModule, SharedGroupModule, CareAccessModule, AlertPreferenceModule],
  controllers: [AppController],
  providers: [AppService, PrismaService],
})
export class AppModule { }
