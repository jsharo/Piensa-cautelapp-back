import { createHmac, randomInt, timingSafeEqual } from 'crypto';
import { BadRequestException, Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PASSWORD_RESET_SENDER } from '../sms/password-reset-sender';
import type { PasswordResetSender } from '../sms/password-reset-sender';
import { normalizePhone } from './normalize-phone';
import { getJwtSecret } from './jwt-secret';
import { SessionService } from './session.service';
import { RecoveryAttemptTracker } from './recovery-attempt.tracker';

const CODE_TTL_MS = 15 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;
const MAX_ATTEMPTS = 5;
const GENERIC_MESSAGE = 'Si el celular está registrado, enviaremos un código de verificación.';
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
    @Inject(PASSWORD_RESET_SENDER) private readonly sender: PasswordResetSender,
    private readonly sessions: SessionService,
    private readonly recoveryAttempts: RecoveryAttemptTracker,
  ) {}

  async requestCode(telefono: string): Promise<{ message: string }> {
    const normalized = normalizePhone(telefono);
    this.recoveryAttempts.assertAllowed(`request:${normalized}`);

    if (!this.sender.canSend()) {
      throw new ServiceUnavailableException(
        'El envío de SMS no está disponible. Inténtalo más tarde.',
      );
    }

    const user = await this.findUserByPhone(normalized);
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

    const sent = await this.sender.sendPasswordResetCode(normalizePhone(user.telefono), code);
    if (!sent) {
      await this.prisma.passwordReset.deleteMany({
        where: { id_usuario: user.id_usuario, code: codeHash },
      });
    }

    return { message: GENERIC_MESSAGE };
  }

  async verifyCode(telefono: string, code: string): Promise<{ message: string }> {
    this.recoveryAttempts.assertAllowed(`verify:${normalizePhone(telefono)}`);
    const valid = await this.prisma.$transaction(async (tx) => {
      const result = await this.evaluateCode(tx, telefono, code);
      return result.ok;
    });
    if (!valid) {
      throw new BadRequestException(INVALID_CODE_MESSAGE);
    }
    return { message: 'Código verificado correctamente' };
  }

  async resetPassword(telefono: string, code: string, newPassword: string): Promise<{ message: string }> {
    this.recoveryAttempts.assertAllowed(`reset:${normalizePhone(telefono)}`);
    const passwordHash = await bcrypt.hash(newPassword, 10);
    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await this.evaluateCode(tx, telefono, code);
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
    telefono: string,
    code: string,
  ): Promise<{ ok: true; id_usuario: number } | { ok: false }> {
    const user = await this.findUserByPhone(telefono, tx);
    if (!user) {
      return { ok: false };
    }

    const record = await this.lockRow(tx, user.id_usuario);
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

  private async findUserByPhone(
    telefono: string,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    const normalized = normalizePhone(telefono);
    const digits = normalized.replace(/\D/g, '');
    const suffix = digits.slice(-9);
    const candidates = await db.usuario.findMany({
      where: {
        OR: [
          { telefono: normalized },
          { telefono: digits },
          { telefono: `+${digits}` },
          ...(suffix.length === 9 ? [{ telefono: { endsWith: suffix } }] : []),
        ],
      },
      select: { id_usuario: true, telefono: true },
      take: 5,
    });
    const matches = candidates.filter((user) => {
      const stored = normalizePhone(user.telefono);
      return stored === normalized || stored.replace(/\D/g, '') === digits;
    });
    return matches.length === 1 ? matches[0] : null;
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
