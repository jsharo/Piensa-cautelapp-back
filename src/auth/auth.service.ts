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

const SESSION_TTL = '7d';
const REMEMBER_TTL = '30d';
const DUMMY_PASSWORD_HASH = '$2b$10$vdAScm0hNN9eKZoMx6MjouDv8DGF3bLssmfNKYjFlph6x1dloGDf2';

type PublicUser = {
  id_usuario: number;
  nombre: string;
  nombre_usuario: string;
  email: string;
  telefono: string;
  especialidad: string | null;
  foto_url: string | null;
  created_at: Date;
  updated_at: Date;
};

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
      const user = await this.prisma.usuario.create({
        data: {
          nombre,
          nombre_usuario: nombreUsuario,
          email,
          telefono,
          especialidad: dto.especialidad?.trim() || null,
          contrasena: hash,
        },
      });
      const token = await this.signToken(user.id_usuario, user.email, user.token_version, SESSION_TTL);
      return { user: this.toPublicUser(user), access_token: token, expires_in: SESSION_TTL };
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
        user: this.toPublicUser(user),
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

  logout(userId: number, sessionId?: string) {
    return this.sessions.revoke(userId, sessionId);
  }

  async me(userId: number) {
    const user = await this.prisma.usuario.findUnique({ where: { id_usuario: userId } });
    if (!user) {
      throw new UnauthorizedException('Usuario no encontrado. Token inválido o usuario eliminado.');
    }
    return this.toPublicUser(user);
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

  private async buildUsername(requested: string | undefined, email: string): Promise<string> {
    const base = (requested?.trim().toLowerCase() || email.split('@')[0] || 'usuario')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9_]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 24) || 'usuario';

    for (let attempt = 0; attempt < 20; attempt += 1) {
      const suffix = attempt === 0 ? '' : String(attempt + 1);
      const candidate = `${base}${suffix}`.slice(0, 30);
      if (candidate.length < 3) {
        continue;
      }
      const exists = await this.prisma.usuario.findUnique({ where: { nombre_usuario: candidate } });
      if (!exists) {
        return candidate;
      }
    }

    return `u${Date.now().toString().slice(-8)}`;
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
    sessionId?: string,
  ) {
    const payload = {
      id_usuario: sub,
      email,
      tv: tokenVersion,
      ...(sessionId ? { sid: sessionId } : {}),
    };
    const options: JwtSignOptions = { expiresIn: expiresIn as JwtSignOptions['expiresIn'] };
    return this.jwt.signAsync(payload, options);
  }

  private toPublicUser(user: PublicUser): PublicUser {
    return {
      id_usuario: user.id_usuario,
      nombre: user.nombre,
      nombre_usuario: user.nombre_usuario,
      email: user.email,
      telefono: user.telefono,
      especialidad: user.especialidad,
      foto_url: user.foto_url,
      created_at: user.created_at,
      updated_at: user.updated_at,
    };
  }
}
