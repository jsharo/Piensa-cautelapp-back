import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { Prisma, RolGrupo } from '@prisma/client';
import { randomBytes } from 'crypto';
import { CareAccessService } from '../access/care-access.service';
import { nameMatcher } from '../device/name-search';

const publicUserSelect = {
  select: {
    id_usuario: true,
    nombre: true,
    nombre_usuario: true,
    email: true,
    foto_url: true,
    especialidad: true,
  },
};

const groupInclude = {
  miembros: { include: { usuario: publicUserSelect } },
  dispositivos: { include: { adulto: { include: { dispositivo: true } } } },
} as const;

type GroupRecord = Prisma.GrupoGetPayload<{ include: typeof groupInclude }>;
type SharedRecord = Prisma.GrupoDispositivoGetPayload<{
  include: { adulto: { include: { dispositivo: true } } };
}>;

@Injectable()
export class SharedGroupService {
  constructor(
    private prisma: PrismaService,
    private access: CareAccessService,
  ) {}

  async createGroup(userId: number, name?: string) {
    const nombre = this.normalizeName(name);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const code = randomBytes(4).toString('hex');
      try {
        const group = await this.prisma.grupo.create({
          data: {
            nombre,
            codigo_invitacion: code,
            id_usuario_creador: userId,
            miembros: {
              create: { id_usuario: userId, id_usuario_invito: null, rol: RolGrupo.ADMINISTRADOR },
            },
          },
        });
        return this.groupWithMembers(group.id_grupo, userId);
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002' && attempt < 4) {
          continue;
        }
        throw error;
      }
    }
    throw new ConflictException('No se pudo generar un código de invitación único');
  }

  async joinGroupByCode(userId: number, code: string) {
    const normalized = this.normalizeCode(code);
    const group = await this.prisma.grupo.findUnique({
      where: { codigo_invitacion: normalized },
      include: { miembros: true },
    });
    if (!group) {
      throw new NotFoundException('Código de grupo inválido');
    }

    const alreadyMember = group.miembros.some((member) => member.id_usuario === userId);
    if (alreadyMember) {
      return this.groupWithMembers(group.id_grupo, userId);
    }

    const usuario = await this.prisma.usuario.findUnique({
      where: { id_usuario: userId },
      select: { id_usuario: true },
    });
    if (!usuario) {
      throw new NotFoundException('Usuario no encontrado');
    }

    try {
      await this.prisma.grupoMiembro.create({
        data: {
          id_grupo: group.id_grupo,
          id_usuario: userId,
          id_usuario_invito: group.id_usuario_creador,
          rol: RolGrupo.MIEMBRO,
        },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return this.groupWithMembers(group.id_grupo, userId);
      }
      throw error;
    }

    return this.groupWithMembers(group.id_grupo, userId);
  }

  async getGroupByUser(userId: number, query?: string) {
    const text = typeof query === 'string' ? query.trim() : '';
    if (text.length > 120) {
      throw new BadRequestException('La búsqueda no puede superar 120 caracteres');
    }
    const groups = await this.prisma.grupo.findMany({
      where: { miembros: { some: { id_usuario: userId } } },
      include: groupInclude,
      orderBy: { created_at: 'desc' },
    });
    const matches = nameMatcher(text);
    return groups
      .filter((group) => matches(group.nombre))
      .map((group) => this.toLegacyGroup(group, userId));
  }

  async getGroupDetail(groupId: number, userId: number) {
    await this.assertMember(groupId, userId);
    const group = await this.groupWithMembers(groupId, userId);
    if (!group) throw new NotFoundException('Grupo no encontrado');
    return group;
  }

  async getGroupByCode(code: string) {
    const group = await this.prisma.grupo.findUnique({
      where: { codigo_invitacion: this.normalizeCode(code) },
      include: { _count: { select: { miembros: true } } },
    });
    if (!group) {
      throw new NotFoundException('Código de grupo inválido');
    }
    return {
      id: group.id_grupo,
      name: group.nombre,
      code: group.codigo_invitacion,
      created_by: group.id_usuario_creador,
      created_at: group.created_at,
      memberCount: group._count.miembros,
    };
  }

  async leaveGroup(userId: number, groupId: number) {
    const group = await this.prisma.grupo.findUnique({ where: { id_grupo: groupId } });
    if (!group) throw new NotFoundException('Grupo no encontrado');
    await this.assertMember(groupId, userId);

    const membership = await this.prisma.grupoMiembro.findUnique({
      where: { id_grupo_id_usuario: { id_grupo: groupId, id_usuario: userId } },
    });
    if (membership?.rol === RolGrupo.ADMINISTRADOR || group.id_usuario_creador === userId) {
      const successor = await this.prisma.grupoMiembro.findFirst({
        where: { id_grupo: groupId, id_usuario: { not: userId } },
        orderBy: { unido_en: 'asc' },
      });
      if (!successor) {
        await this.prisma.grupo.delete({ where: { id_grupo: groupId } });
        return { message: 'Grupo eliminado exitosamente' };
      }
      await this.prisma.$transaction(async (tx) => {
        await this.unshareOwnedDevices(tx, groupId, userId);
        await tx.grupoMiembro.delete({
          where: { id_grupo_id_usuario: { id_grupo: groupId, id_usuario: userId } },
        });
        await tx.grupoMiembro.update({
          where: { id_grupo_id_usuario: { id_grupo: groupId, id_usuario: successor.id_usuario } },
          data: { rol: RolGrupo.ADMINISTRADOR },
        });
        await tx.grupo.update({
          where: { id_grupo: groupId },
          data: { id_usuario_creador: successor.id_usuario },
        });
      });
      return { message: 'Saliste del grupo y el administrador pasó a otro miembro' };
    }

    await this.prisma.$transaction(async (tx) => {
      await this.unshareOwnedDevices(tx, groupId, userId);
      await tx.grupoMiembro.delete({
        where: { id_grupo_id_usuario: { id_grupo: groupId, id_usuario: userId } },
      });
    });
    return { message: 'Has salido del grupo exitosamente' };
  }

  async removeMember(requesterId: number, groupId: number, memberIdToRemove: number) {
    const group = await this.prisma.grupo.findUnique({
      where: { id_grupo: groupId },
      include: { miembros: true },
    });
    if (!group) throw new NotFoundException('Grupo no encontrado');
    await this.assertMember(groupId, requesterId);
    await this.assertAdmin(groupId, requesterId);
    const target = group.miembros.find((member) => member.id_usuario === memberIdToRemove);
    if (!target) {
      throw new NotFoundException('El usuario no es miembro del grupo');
    }
    if (target.rol === RolGrupo.ADMINISTRADOR || memberIdToRemove === group.id_usuario_creador) {
      throw new BadRequestException('No se puede expulsar al administrador del grupo');
    }
    await this.prisma.$transaction(async (tx) => {
      await this.unshareOwnedDevices(tx, groupId, memberIdToRemove);
      await tx.grupoMiembro.delete({
        where: { id_grupo_id_usuario: { id_grupo: groupId, id_usuario: memberIdToRemove } },
      });
    });
    return { message: 'Miembro expulsado exitosamente', removedUserId: memberIdToRemove };
  }

  async getGroupMembers(groupId: number, userId: number) {
    await this.assertMember(groupId, userId);
    const group = await this.prisma.grupo.findUnique({
      where: { id_grupo: groupId },
      include: { miembros: { include: { usuario: publicUserSelect } } },
    });
    if (!group) throw new NotFoundException('Grupo no encontrado');
    return {
      group_id: group.id_grupo,
      created_by: group.id_usuario_creador,
      members: group.miembros.map((member) => ({
        group_id: member.id_grupo,
        user_id: member.id_usuario,
        invited_by: member.id_usuario_invito,
        joined_at: member.unido_en,
        is_creator: this.isAdmin(member, group.id_usuario_creador),
        role: this.memberRole(member, group.id_usuario_creador),
        user: {
          ...member.usuario,
          imagen: member.usuario.foto_url,
        },
      })),
    };
  }

  async shareDeviceWithGroup(groupId: number, adultoId: number, sharedBy: number) {
    await this.assertMember(groupId, sharedBy);
    await this.access.assertOwner(sharedBy, adultoId);
    try {
      const created = await this.prisma.grupoDispositivo.create({
        data: {
          id_grupo: groupId,
          id_adulto: adultoId,
          id_usuario_compartio: sharedBy,
        },
        include: { adulto: { include: { dispositivo: true } } },
      });
      return this.toLegacyShared(created);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('Este dispositivo ya está compartido en el grupo');
      }
      throw error;
    }
  }

  async unshareDeviceFromGroup(groupId: number, adultoId: number, userId: number) {
    await this.assertMember(groupId, userId);
    const sharedDevice = await this.prisma.grupoDispositivo.findUnique({
      where: { id_grupo_id_adulto: { id_grupo: groupId, id_adulto: adultoId } },
    });
    if (!sharedDevice) throw new NotFoundException('Este dispositivo no está compartido en el grupo');
    await this.access.assertOwner(userId, adultoId);
    await this.prisma.grupoDispositivo.delete({
      where: { id_grupo_id_adulto: { id_grupo: groupId, id_adulto: adultoId } },
    });
    return { message: 'Dispositivo descompartido exitosamente' };
  }

  async getSharedDevicesInGroup(groupId: number, userId: number) {
    await this.assertMember(groupId, userId);
    const rows = await this.prisma.grupoDispositivo.findMany({
      where: { id_grupo: groupId },
      include: { adulto: { include: { dispositivo: true } } },
    });
    return rows.map((row) => this.toLegacyShared(row));
  }

  async getMyDevicesInGroup(groupId: number, userId: number) {
    await this.assertMember(groupId, userId);
    const owned = await this.prisma.adultoMayor.findMany({
      where: { id_usuario_propietario: userId },
      include: { dispositivo: true },
      orderBy: { nombre: 'asc' },
    });
    const shared = await this.prisma.grupoDispositivo.findMany({
      where: {
        id_grupo: groupId,
        id_adulto: { in: owned.map((adult) => adult.id_adulto) },
      },
      select: { id_adulto: true, compartido_en: true },
    });
    const sharedByAdult = new Map(shared.map((row) => [row.id_adulto, row.compartido_en]));
    return {
      group_id: groupId,
      dispositivos: owned.map((adult) => ({
        id_adulto: adult.id_adulto,
        nombre: adult.nombre,
        fecha_nacimiento: adult.fecha_nacimiento,
        afeccion: adult.afeccion,
        foto_url: adult.foto_url,
        id_dispositivo: adult.id_dispositivo,
        dispositivo: adult.dispositivo,
        compartido: sharedByAdult.has(adult.id_adulto),
        compartido_en: sharedByAdult.get(adult.id_adulto) ?? null,
      })),
    };
  }

  async getMySharedDevices(userId: number) {
    const rows = await this.prisma.grupoDispositivo.findMany({
      where: { grupo: { miembros: { some: { id_usuario: userId } } } },
      include: {
        adulto: { include: { dispositivo: true } },
        grupo: true,
      },
    });
    return rows.map((row) => ({
      ...this.toLegacyShared(row),
      groupName: row.grupo.nombre,
      groupCode: row.grupo.codigo_invitacion,
    }));
  }

  private async assertMember(groupId: number, userId: number): Promise<void> {
    if (!Number.isInteger(groupId) || groupId <= 0) {
      throw new BadRequestException('Identificador de grupo inválido');
    }
    const member = await this.prisma.grupoMiembro.findUnique({
      where: { id_grupo_id_usuario: { id_grupo: groupId, id_usuario: userId } },
    });
    if (!member) {
      throw new ForbiddenException('No perteneces a este grupo');
    }
  }

  private async assertAdmin(groupId: number, userId: number): Promise<void> {
    const member = await this.prisma.grupoMiembro.findUnique({
      where: { id_grupo_id_usuario: { id_grupo: groupId, id_usuario: userId } },
    });
    if (!member || member.rol !== RolGrupo.ADMINISTRADOR) {
      throw new ForbiddenException('Solo el administrador del grupo puede hacer esto');
    }
  }

  private async unshareOwnedDevices(tx: Prisma.TransactionClient, groupId: number, userId: number) {
    await tx.grupoDispositivo.deleteMany({
      where: {
        id_grupo: groupId,
        adulto: { id_usuario_propietario: userId },
      },
    });
  }

  private normalizeName(name?: string) {
    const trimmed = typeof name === 'string' ? name.trim() : '';
    if (!trimmed) return 'Mi grupo';
    if (trimmed.length > 80) {
      throw new BadRequestException('El nombre del grupo no puede superar 80 caracteres');
    }
    return trimmed;
  }

  private normalizeCode(code: string) {
    const normalized = code.replace(/\s+/g, '').toLowerCase();
    if (!/^[0-9a-f]{8}$/.test(normalized)) {
      throw new BadRequestException('Código de grupo inválido');
    }
    return normalized;
  }

  private memberRole(member: { id_usuario: number; rol?: RolGrupo | null }, creatorId: number): RolGrupo {
    if (member.rol === RolGrupo.ADMINISTRADOR || member.rol === RolGrupo.MIEMBRO) {
      return member.rol;
    }
    return member.id_usuario === creatorId ? RolGrupo.ADMINISTRADOR : RolGrupo.MIEMBRO;
  }

  private isAdmin(member: { id_usuario: number; rol?: RolGrupo | null }, creatorId: number): boolean {
    return this.memberRole(member, creatorId) === RolGrupo.ADMINISTRADOR;
  }

  private async groupWithMembers(groupId: number, userId: number) {
    const group = await this.prisma.grupo.findUnique({
      where: { id_grupo: groupId },
      include: groupInclude,
    });
    return group ? this.toLegacyGroup(group, userId) : null;
  }

  private toLegacyGroup(group: GroupRecord, userId: number) {
    const self = group.miembros.find((member) => member.id_usuario === userId);
    const isAdmin = self ? this.isAdmin(self, group.id_usuario_creador) : group.id_usuario_creador === userId;
    return {
      id: group.id_grupo,
      name: group.nombre,
      code: group.codigo_invitacion,
      created_by: group.id_usuario_creador,
      created_at: group.created_at,
      role: isAdmin ? RolGrupo.ADMINISTRADOR : RolGrupo.MIEMBRO,
      is_creator: isAdmin,
      members: group.miembros.map((member) => ({
        id: `${member.id_grupo}-${member.id_usuario}`,
        group_id: member.id_grupo,
        user_id: member.id_usuario,
        invited_by: member.id_usuario_invito,
        joined_at: member.unido_en,
        is_creator: this.isAdmin(member, group.id_usuario_creador),
        role: this.memberRole(member, group.id_usuario_creador),
        user: {
          ...member.usuario,
          imagen: member.usuario.foto_url,
        },
      })),
      sharedDevices: group.dispositivos.map((item) => this.toLegacyShared(item)),
    };
  }

  private toLegacyShared(row: SharedRecord) {
    return {
      id: `${row.id_grupo}-${row.id_adulto}`,
      group_id: row.id_grupo,
      adulto_id: row.id_adulto,
      shared_by: row.id_usuario_compartio,
      shared_at: row.compartido_en,
      adulto: row.adulto
        ? {
            id_adulto: row.adulto.id_adulto,
            nombre: row.adulto.nombre,
            fecha_nacimiento: row.adulto.fecha_nacimiento,
            afeccion: row.adulto.afeccion,
            foto_url: row.adulto.foto_url,
            id_dispositivo: row.adulto.id_dispositivo,
            dispositivo: row.adulto.dispositivo,
          }
        : undefined,
    };
  }
}
