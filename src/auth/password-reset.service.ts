import { createHmac, randomInt, timingSafeEqual } from 'crypto';
import { BadRequestException, Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PASSWORD_RESET_MAILER } from '../email/password-reset-mailer';
import type { PasswordResetMailer } from '../email/password-reset-mailer';
import { normalizeEmail } from './normalize-email';
import { getJwtSecret } from './jwt-secret';
import { SessionService } from './session.service';

const CODE_TTL_MS = 15 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;
const MAX_ATTEMPTS = 5;
const GENERIC_MESSAGE = 'Si el correo está registrado, enviaremos un código de verificación.';
const INVALID_CODE_MESSAGE = 'Código inválido o expirado';

type ResetRow = {
  id_usuario: number;
  code: string;
  expires_at: Date;
  attempts: number;
};

@Injectable()
export class PasswordResetService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(PASSWORD_RESET_MAILER) private readonly mailer: PasswordResetMailer,
    private readonly sessions: SessionService,
  ) {}

  async requestCode(email: string): Promise<{ message: string }> {
    if (!this.mailer.canSend()) {
      throw new ServiceUnavailableException(
        'El envío de correo no está disponible. Inténtalo más tarde.',
      );
    }

    const normalized = normalizeEmail(email);
    const users = await this.prisma.usuario.findMany({
      where: { email: { equals: normalized, mode: 'insensitive' } },
      take: 2,
    });
    const user = users.length === 1 ? users[0] : null;
    if (!user) {
      return { message: GENERIC_MESSAGE };
    }

    const code = randomInt(100000, 1000000).toString();
    const codeHash = this.hashCode(user.id_usuario, code);
    const now = Date.now();
    const expiresAt = new Date(now + CODE_TTL_MS);

    const issued = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`
        INSERT INTO "password_reset" ("id_usuario", "code", "expires_at", "attempts")
        VALUES (${user.id_usuario}, ${codeHash}, ${expiresAt}, 0)
        ON CONFLICT ("id_usuario") DO NOTHING
      `;
      const existing = await this.lockRow(tx, user.id_usuario);
      if (!existing) {
        return false;
      }
      if (existing.code === codeHash) {
        return true;
      }

      const expiry = new Date(existing.expires_at).getTime();
      if (expiry > now) {
        const ageMs = CODE_TTL_MS - (expiry - now);
        if (existing.attempts >= MAX_ATTEMPTS || ageMs < RESEND_COOLDOWN_MS) {
          return false;
        }
        await tx.passwordReset.update({
          where: { id_usuario: user.id_usuario },
          data: { code: codeHash, expires_at: expiresAt, attempts: existing.attempts },
        });
        return true;
      }

      await tx.passwordReset.update({
        where: { id_usuario: user.id_usuario },
        data: { code: codeHash, expires_at: expiresAt, attempts: 0 },
      });
      return true;
    });

    if (!issued) {
      return { message: GENERIC_MESSAGE };
    }

    const sent = await this.mailer.sendPasswordResetEmail(user.email, code, user.nombre);
    if (!sent) {
      await this.prisma.passwordReset.deleteMany({
        where: { id_usuario: user.id_usuario, code: codeHash },
      });
    }

    return { message: GENERIC_MESSAGE };
  }

  async verifyCode(email: string, code: string): Promise<{ message: string }> {
    const valid = await this.prisma.$transaction(async (tx) => {
      const result = await this.evaluateCode(tx, email, code);
      return result.ok;
    });
    if (!valid) {
      throw new BadRequestException(INVALID_CODE_MESSAGE);
    }
    return { message: 'Código verificado correctamente' };
  }

  async resetPassword(email: string, code: string, newPassword: string): Promise<{ message: string }> {
    const passwordHash = await bcrypt.hash(newPassword, 10);
    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await this.evaluateCode(tx, email, code);
      if (!result.ok) {
        return false;
      }

      await tx.passwordReset.delete({ where: { id_usuario: result.id_usuario } });
      await tx.usuario.update({
        where: { id_usuario: result.id_usuario },
        data: {
          contrasena: passwordHash,
          token_version: { increment: 1 },
        },
      });
      await this.sessions.revokeAll(result.id_usuario, tx);
      return true;
    });

    if (!updated) {
      throw new BadRequestException(INVALID_CODE_MESSAGE);
    }
    return { message: 'Contraseña actualizada correctamente' };
  }

  private async evaluateCode(
    tx: Prisma.TransactionClient,
    email: string,
    code: string,
  ): Promise<{ ok: true; id_usuario: number } | { ok: false }> {
    const users = await tx.usuario.findMany({
      where: { email: { equals: normalizeEmail(email), mode: 'insensitive' } },
      take: 2,
    });
    if (users.length !== 1) {
      return { ok: false };
    }

    const record = await this.lockRow(tx, users[0].id_usuario);
    if (!record) {
      return { ok: false };
    }
    if (new Date(record.expires_at).getTime() <= Date.now()) {
      await tx.passwordReset.delete({ where: { id_usuario: record.id_usuario } });
      return { ok: false };
    }
    if (record.attempts >= MAX_ATTEMPTS) {
      return { ok: false };
    }
    if (!this.codesMatch(record.code, record.id_usuario, code)) {
      await tx.passwordReset.update({
        where: { id_usuario: record.id_usuario },
        data: { attempts: { increment: 1 } },
      });
      return { ok: false };
    }
    return { ok: true, id_usuario: record.id_usuario };
  }

  private async lockRow(tx: Prisma.TransactionClient, idUsuario: number): Promise<ResetRow | null> {
    const rows = await tx.$queryRaw<ResetRow[]>`
      SELECT "id_usuario", "code", "expires_at", "attempts"
      FROM "password_reset"
      WHERE "id_usuario" = ${idUsuario}
      FOR UPDATE
    `;
    return rows[0] ?? null;
  }

  private hashCode(idUsuario: number, code: string): string {
    return createHmac('sha256', getJwtSecret()).update(`${idUsuario}:${code}`).digest('hex');
  }

  private codesMatch(storedHash: string, idUsuario: number, code: string): boolean {
    const actual = Buffer.from(this.hashCode(idUsuario, code), 'hex');
    const expected = Buffer.from(storedHash, 'hex');
    if (actual.length === 0 || actual.length !== expected.length) {
      return false;
    }
    return timingSafeEqual(actual, expected);
  }
}
