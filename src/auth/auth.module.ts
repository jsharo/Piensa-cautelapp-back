import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { JwtStrategy } from './jwt.strategy';
import { SmsModule } from '../sms/sms.module';
import { PasswordResetService } from './password-reset.service';
import { LoginAttemptTracker } from './login-attempt.tracker';
import { RecoveryAttemptTracker } from './recovery-attempt.tracker';
import { SessionService } from './session.service';
import { getJwtSecret } from './jwt-secret';

@Module({
  imports: [
    PassportModule.register({ defaultStrategy: 'jwt' }),
    JwtModule.register({
      secret: getJwtSecret(),
      signOptions: { expiresIn: '7d' },
    }),
    SmsModule,
  ],
  controllers: [AuthController],
  providers: [AuthService, JwtStrategy, PasswordResetService, LoginAttemptTracker, RecoveryAttemptTracker, SessionService],
  exports: [AuthService, JwtModule, SessionService],
})
export class AuthModule {}
