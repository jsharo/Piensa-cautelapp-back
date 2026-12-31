import { ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService, JwtSignOptions } from '@nestjs/jwt';
import { Prisma } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../prisma/prisma.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { LoginAttemptTracker } from './login-attempt.tracker';
import { PasswordResetService } from './password-reset.service';
import { normalizeEmail } from './normalize-email';
import { SessionService } from './session.service';
import { toPublicUser } from '../user/public-user';

const SESSION_TTL = '7d';
const REMEMBER_TTL = '30d';
const DUMMY_PASSWORD_HASH = '$2b$10$vdAScm0hNN9eKZoMx6MjouDv8DGF3bLssmfNKYjFlph6x1dloGDf2';

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly passwordReset: PasswordResetService,
    private readonly loginAttempts: LoginAttemptTracker,
    private readonly sessions: SessionService,
  ) {}

  async register(dto: RegisterDto) {
    const email = normalizeEmail(dto.email);
    const telefono = dto.telefono.trim();
    const nombreUsuario = dto.nombre_usuario.trim().toLowerCase();
    const nombre = dto.nombre?.trim() || nombreUsuario;

    const existing = await this.prisma.usuario.findFirst({
      where: {
        OR: [
          { email: { equals: email, mode: 'insensitive' } },
          { telefono },
          { nombre_usuario: nombreUsuario },
        ],
      },
    });
    if (existing?.nombre_usuario === nombreUsuario) {
      throw new ConflictException('Ese usuario ya está registrado');
    }
    if (existing) {
      throw new ConflictException('El correo o teléfono ya está registrado');
    }

    const hash = await bcrypt.hash(dto.contrasena, 10);

    try {
      const { user, session } = await this.prisma.$transaction(async (tx) => {
        const created = await tx.usuario.create({
          data: {
            nombre,
            nombre_usuario: nombreUsuario,
            email,
            telefono,
            especialidad: dto.especialidad?.trim() || null,
            contrasena: hash,
          },
        });
        const opened = await this.sessions.open(created.id_usuario, false, undefined, tx);
        return { user: created, session: opened };
      });
      const token = await this.signToken(user.id_usuario, user.email, user.token_version, SESSION_TTL, session.id);
      return { user: toPublicUser(user), access_token: token, expires_in: SESSION_TTL };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const target = Array.isArray(error.meta?.target) ? error.meta.target.join(',') : String(error.meta?.target ?? '');
        if (target.includes('nombre_usuario')) {
          throw new ConflictException('Ese usuario ya está registrado');
        }
        throw new ConflictException('El correo o teléfono ya está registrado');
      }
      throw error;
    }
  }

  async login(dto: LoginDto) {
    const identificador = (dto.identificador || dto.email || '').trim();
    const attemptKey = identificador.toLowerCase();
    this.loginAttempts.beginAttempt(attemptKey);
    let outcome: 'success' | 'failure' | 'cancel' = 'cancel';
    try {
      const user = await this.findLoginUser(identificador);
      const passwordMatches = await bcrypt.compare(dto.contrasena, user?.contrasena ?? DUMMY_PASSWORD_HASH);
      if (!user || !passwordMatches) {
        outcome = 'failure';
        throw new UnauthorizedException('Credenciales inválidas');
      }

      outcome = 'success';
      const remember = dto.remember === true;
      const expiresIn = remember ? REMEMBER_TTL : SESSION_TTL;
      const session = await this.sessions.open(user.id_usuario, remember, dto.dispositivo);
      const token = await this.signToken(
        user.id_usuario,
        user.email,
        user.token_version,
        expiresIn,
        session.id,
      );
      return {
        user: toPublicUser(user),
        access_token: token,
        expires_in: expiresIn,
      };
    } finally {
      if (outcome === 'success') {
        this.loginAttempts.completeAttempt(attemptKey, true);
      } else if (outcome === 'failure') {
        this.loginAttempts.completeAttempt(attemptKey, false);
      } else {
        this.loginAttempts.cancelAttempt(attemptKey);
      }
    }
  }

  async logout(userId: number, sessionId?: string) {
    await this.sessions.revoke(userId, sessionId);
    return { success: true, message: 'Sesión cerrada' };
  }

  async me(userId: number) {
    const user = await this.prisma.usuario.findUnique({ where: { id_usuario: userId } });
    if (!user) {
      throw new UnauthorizedException('Usuario no encontrado. Token inválido o usuario eliminado.');
    }
    return toPublicUser(user);
  }

  requestPasswordReset(telefono: string) {
    return this.passwordReset.requestCode(telefono);
  }

  verifyResetCode(telefono: string, code: string) {
    return this.passwordReset.verifyCode(telefono, code);
  }

  resetPassword(telefono: string, code: string, newPassword: string) {
    return this.passwordReset.resetPassword(telefono, code, newPassword);
  }

  private async findLoginUser(identificador: string) {
    if (!identificador) {
      return null;
    }
    if (identificador.includes('@')) {
      const email = normalizeEmail(identificador);
      const exact = await this.prisma.usuario.findUnique({ where: { email } });
      if (exact) {
        return exact;
      }
      const matches = await this.prisma.usuario.findMany({
        where: { email: { equals: email, mode: 'insensitive' } },
        take: 2,
      });
      return matches.length === 1 ? matches[0] : null;
    }

    return this.prisma.usuario.findUnique({
      where: { nombre_usuario: identificador.toLowerCase() },
    });
  }

  private async signToken(
    sub: number,
    email: string,
    tokenVersion: number,
    expiresIn: string,
    sessionId: string,
  ) {
    const payload = {
      id_usuario: sub,
      email,
      tv: tokenVersion,
      sid: sessionId,
    };
    const options: JwtSignOptions = { expiresIn: expiresIn as JwtSignOptions['expiresIn'] };
    return this.jwt.signAsync(payload, options);
  }
}
