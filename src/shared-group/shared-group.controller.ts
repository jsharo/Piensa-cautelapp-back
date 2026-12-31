import { Body, Controller, ForbiddenException, Get, Param, ParseIntPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import { SharedGroupService } from './shared-group.service';
import { JwtAuthGuard } from '../auth/jwt.guard';
import {
  CreateGroupDto,
  JoinGroupDto,
  LeaveGroupDto,
  RemoveMemberDto,
  ShareDeviceDto,
} from './dto/shared-group.dto';

type AuthRequest = { user?: { id_usuario?: number } };

function requireSelf(req: AuthRequest, rawId: unknown): number {
  const id = Number(rawId);
  const authId = Number(req.user?.id_usuario);
  if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(authId) || authId !== id) {
    throw new ForbiddenException('No tienes permiso para realizar esta acción');
  }
  return id;
}

function requireUser(req: AuthRequest): number {
  const id = req.user?.id_usuario;
  if (!Number.isInteger(id) || !id || id <= 0) {
    throw new ForbiddenException('No tienes permiso para realizar esta acción');
  }
  return id;
}

@Controller('shared-group')
@UseGuards(JwtAuthGuard)
export class SharedGroupController {
  constructor(private readonly sharedGroupService: SharedGroupService) {}

  @Post('create')
  async createGroup(@Req() req: AuthRequest, @Body() dto: CreateGroupDto) {
    return this.sharedGroupService.createGroup(requireSelf(req, dto.userId), dto.name);
  }

  @Post('join')
  async joinGroup(@Req() req: AuthRequest, @Body() dto: JoinGroupDto) {
    // La cuenta autenticada es quien se une. El userId del cuerpo queda solo por compatibilidad.
    return this.sharedGroupService.joinGroupByCode(requireUser(req), dto.code);
  }

  @Get('my/:userId')
  async getMyGroups(@Req() req: AuthRequest, @Param('userId') userId: string, @Query('q') q?: string) {
    return this.sharedGroupService.getGroupByUser(requireSelf(req, userId), q);
  }

  @Get('code/:code')
  async getGroupByCode(@Param('code') code: string) {
    return this.sharedGroupService.getGroupByCode(code);
  }

  @Post('leave')
  async leaveGroup(@Req() req: AuthRequest, @Body() dto: LeaveGroupDto) {
    return this.sharedGroupService.leaveGroup(requireSelf(req, dto.userId), dto.groupId);
  }

  @Post('share-device')
  async shareDevice(@Req() req: AuthRequest, @Body() dto: ShareDeviceDto) {
    return this.sharedGroupService.shareDeviceWithGroup(dto.groupId, dto.adultoId, requireSelf(req, dto.userId));
  }

  @Post('unshare-device')
  async unshareDevice(@Req() req: AuthRequest, @Body() dto: ShareDeviceDto) {
    return this.sharedGroupService.unshareDeviceFromGroup(dto.groupId, dto.adultoId, requireSelf(req, dto.userId));
  }

  @Get('devices/:groupId')
  async getGroupDevices(@Req() req: AuthRequest, @Param('groupId', ParseIntPipe) groupId: number) {
    return this.sharedGroupService.getSharedDevicesInGroup(groupId, requireUser(req));
  }

  @Get('my-shared-devices/:userId')
  async getMySharedDevices(@Req() req: AuthRequest, @Param('userId') userId: string) {
    return this.sharedGroupService.getMySharedDevices(requireSelf(req, userId));
  }

  @Post('remove-member')
  async removeMember(@Req() req: AuthRequest, @Body() dto: RemoveMemberDto) {
    return this.sharedGroupService.removeMember(requireSelf(req, dto.requesterId), dto.groupId, dto.memberIdToRemove);
  }

  @Get('members/:groupId')
  async getGroupMembers(@Req() req: AuthRequest, @Param('groupId', ParseIntPipe) groupId: number) {
    return this.sharedGroupService.getGroupMembers(groupId, requireUser(req));
  }

  @Get(':groupId/mis-dispositivos')
  async getMyDevicesInGroup(@Req() req: AuthRequest, @Param('groupId', ParseIntPipe) groupId: number) {
    return this.sharedGroupService.getMyDevicesInGroup(groupId, requireUser(req));
  }

  @Get(':groupId')
  async getGroupDetail(@Req() req: AuthRequest, @Param('groupId', ParseIntPipe) groupId: number) {
    return this.sharedGroupService.getGroupDetail(groupId, requireUser(req));
  }
}
