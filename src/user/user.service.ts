import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { PrismaService } from '../prisma/prisma.service';
import { normalizeEmail } from '../auth/normalize-email';
import { SessionService } from '../auth/session.service';
import { CloudinaryService } from '../media/cloudinary.service';
import * as bcrypt from 'bcrypt';

@Injectable()
export class UserService {
  constructor(
    private prisma: PrismaService,
    private sessions: SessionService,
    private media: CloudinaryService,
  ) {}

  async create(dto: CreateUserDto) {
    const email = normalizeEmail(dto.email);
    const exists = await this.prisma.usuario.findFirst({
      where: { email: { equals: email, mode: 'insensitive' } },
    });
    if (exists) throw new ConflictException('Email ya registrado');
    throw new BadRequestException('Usa el registro de autenticación para crear la cuenta');
  }

  async findAll(callerId: number) {
    const users = await this.prisma.usuario.findMany({
      where: { id_usuario: callerId },
    });
    return users.map((user) => this.toPublicUser(user));
  }

  async findOne(id: number) {
    const user = await this.prisma.usuario.findUnique({ where: { id_usuario: id } });
    if (!user) throw new NotFoundException('Usuario no encontrado');
    return this.toPublicUser(user);
  }

  async update(id: number, dto: UpdateUserDto) {
    const data: Prisma.UsuarioUpdateInput = {};

    if (dto.nombre !== undefined) {
      data.nombre = dto.nombre.trim();
    }
    const incomingPhoto = dto.foto_url ?? dto.imagen;
    if (incomingPhoto !== undefined) {
      data.foto_url = incomingPhoto
        ? await this.media.storeImage(incomingPhoto, `tatara/usuarios/${id}`)
        : null;
    }
    if (dto.especialidad !== undefined) {
      data.especialidad = dto.especialidad;
    }
    if (dto.contrasena !== undefined) {
      if (!dto.contrasena_actual) {
        throw new BadRequestException('Debes indicar la contraseña actual');
      }
      const current = await this.prisma.usuario.findUnique({
        where: { id_usuario: id },
        select: { contrasena: true },
      });
      if (!current) throw new NotFoundException('Usuario no encontrado');
      const matches = await bcrypt.compare(dto.contrasena_actual, current.contrasena);
      if (!matches) {
        throw new BadRequestException('La contraseña actual no es correcta');
      }
      data.contrasena = await bcrypt.hash(dto.contrasena, 10);
      data.token_version = { increment: 1 };
    }
    if (dto.email !== undefined) {
      const email = normalizeEmail(dto.email);
      const emailExists = await this.prisma.usuario.findFirst({
        where: { email: { equals: email, mode: 'insensitive' } },
      });
      if (emailExists && emailExists.id_usuario !== id) {
        throw new ConflictException('Este correo electrónico ya está en uso');
      }
      data.email = email;
    }
    if (dto.telefono !== undefined) {
      const telefono = dto.telefono.trim();
      const phoneExists = await this.prisma.usuario.findFirst({ where: { telefono } });
      if (phoneExists && phoneExists.id_usuario !== id) {
        throw new ConflictException('Este teléfono ya está en uso');
      }
      data.telefono = telefono;
    }

    try {
      const user = await this.prisma.usuario.update({
        where: { id_usuario: id },
        data,
      });
      if (dto.contrasena !== undefined) {
        await this.sessions.revokeAll(id);
      }
      return this.toPublicUser(user);
    } catch (error) {
      this.rethrowKnown(error);
    }
  }

  async remove(id: number) {
    const ownsAdults = await this.prisma.adultoMayor.count({
      where: { id_usuario_propietario: id },
    });
    if (ownsAdults > 0) {
      throw new ConflictException('Debes dejar de monitorear tus pulseras antes de borrar la cuenta');
    }
    try {
      await this.prisma.usuario.delete({ where: { id_usuario: id } });
    } catch (error) {
      this.rethrowKnown(error);
    }
    return { success: true };
  }

  async saveFcmToken(userId: number, fcmToken: string): Promise<void> {
    if (fcmToken.length === 0 || fcmToken.length > 4096) {
      throw new BadRequestException('Token de notificaciones inválido');
    }
    try {
      await this.prisma.usuario.update({
        where: { id_usuario: userId },
        data: { fcm_token: fcmToken },
      });
    } catch (error) {
      this.rethrowKnown(error);
    }
  }

  async deleteFcmToken(userId: number): Promise<void> {
    await this.prisma.usuario.update({
      where: { id_usuario: userId },
      data: { fcm_token: null },
    });
  }

  private toPublicUser(user: {
    id_usuario: number;
    nombre: string;
    nombre_usuario: string;
    email: string;
    telefono: string;
    especialidad: string | null;
    foto_url: string | null;
    created_at: Date;
    updated_at: Date;
  }) {
    return {
      id_usuario: user.id_usuario,
      nombre: user.nombre,
      nombre_usuario: user.nombre_usuario,
      email: user.email,
      telefono: user.telefono,
      especialidad: user.especialidad,
      foto_url: user.foto_url,
      imagen: user.foto_url,
      created_at: user.created_at,
      updated_at: user.updated_at,
    };
  }

  private rethrowKnown(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2002') {
        throw new ConflictException('Este correo, usuario o teléfono ya está en uso');
      }
      if (error.code === 'P2025') {
        throw new NotFoundException('Usuario no encontrado');
      }
      if (error.code === 'P2003') {
        throw new ConflictException('No se puede borrar la cuenta mientras sea dueño de una pulsera');
      }
    }
    throw error;
  }
}
