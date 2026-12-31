import { ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class CareAccessService {
  constructor(private readonly prisma: PrismaService) {}

  async canViewAdult(userId: number, adultId: number): Promise<boolean> {
    const adult = await this.prisma.adultoMayor.findUnique({
      where: { id_adulto: adultId },
      select: {
        id_usuario_propietario: true,
        compartidos: {
          select: {
            grupo: {
              select: {
                miembros: {
                  where: { id_usuario: userId },
                  select: { id_usuario: true },
                },
              },
            },
          },
        },
      },
    });
    if (!adult) {
      return false;
    }
    if (adult.id_usuario_propietario === userId) {
      return true;
    }
    return adult.compartidos.some((item) => item.grupo.miembros.length > 0);
  }

  async assertCanViewAdult(userId: number, adultId: number): Promise<void> {
    if (!(await this.canViewAdult(userId, adultId))) {
      throw new ForbiddenException('No tienes permiso para ver este adulto');
    }
  }

  async assertOwner(userId: number, adultId: number): Promise<void> {
    const adult = await this.prisma.adultoMayor.findUnique({
      where: { id_adulto: adultId },
      select: { id_usuario_propietario: true },
    });
    if (!adult || adult.id_usuario_propietario !== userId) {
      throw new ForbiddenException('Solo el dueño de la pulsera puede hacer esto');
    }
  }

  async visibleAdultIds(userId: number): Promise<number[]> {
    const owned = await this.prisma.adultoMayor.findMany({
      where: { id_usuario_propietario: userId },
      select: { id_adulto: true },
    });
    const shared = await this.prisma.grupoDispositivo.findMany({
      where: { grupo: { miembros: { some: { id_usuario: userId } } } },
      select: { id_adulto: true },
    });
    return [...new Set([...owned.map((item) => item.id_adulto), ...shared.map((item) => item.id_adulto)])];
  }

  async caregiverIdsForAdult(adultId: number): Promise<number[]> {
    return (await this.alertAudienceForAdult(adultId)).userIds;
  }

  /** Dueño y miembros de los grupos donde está compartido el adulto. */
  async alertAudienceForAdult(adultId: number): Promise<{ ownerId: number | null; userIds: number[] }> {
    const adult = await this.prisma.adultoMayor.findUnique({
      where: { id_adulto: adultId },
      select: {
        id_usuario_propietario: true,
        compartidos: {
          select: {
            grupo: {
              select: {
                miembros: { select: { id_usuario: true } },
              },
            },
          },
        },
      },
    });
    if (!adult) {
      return { ownerId: null, userIds: [] };
    }
    const ids = new Set<number>([adult.id_usuario_propietario]);
    for (const shared of adult.compartidos) {
      for (const member of shared.grupo.miembros) {
        ids.add(member.id_usuario);
      }
    }
    return { ownerId: adult.id_usuario_propietario, userIds: [...ids] };
  }
}
