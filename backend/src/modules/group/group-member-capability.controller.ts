import { Controller, Delete, Get, HttpCode, Param, Put, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsIn, IsUUID } from 'class-validator';
import { miniProgramApiPath } from '../../common/http/api-paths';
import type { RequestWithId } from '../../common/http/request-id.middleware';
import { AccessGuard } from '../auth/access.guard';
import { GroupMemberCapabilityService, type MemberCapability } from './group-member-capability.service';

const capabilityValues = ['MANAGE_MEMBERS', 'MANAGE_CATEGORIES'] as const;
class CapabilityPath {
  @IsUUID() id!: string;
  @IsUUID() userId!: string;
  @IsIn(capabilityValues) capability!: MemberCapability;
}
class MemberPath {
  @IsUUID() id!: string;
  @IsUUID() userId!: string;
}

@ApiTags('group-member-capabilities')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@Controller(miniProgramApiPath('groups'))
export class GroupMemberCapabilityController {
  constructor(private readonly capabilities: GroupMemberCapabilityService) {}

  @Get(':id/members/:userId/capabilities')
  @ApiOperation({ summary: '圈主查看成员授权；成员查看自身授权' })
  list(@Param() path: MemberPath, @Req() req: RequestWithId) {
    return this.capabilities.list(req.authUser!.id, path.id, path.userId);
  }

  @Put(':id/members/:userId/capabilities/:capability')
  @HttpCode(200)
  @ApiOperation({ summary: '圈主授予普通成员管理能力' })
  grant(@Param() path: CapabilityPath, @Req() req: RequestWithId) {
    return this.capabilities.set(req.authUser!.id, path.id, path.userId, path.capability, true, req.requestId);
  }

  @Delete(':id/members/:userId/capabilities/:capability')
  @HttpCode(200)
  @ApiOperation({ summary: '圈主撤销普通成员管理能力' })
  revoke(@Param() path: CapabilityPath, @Req() req: RequestWithId) {
    return this.capabilities.set(req.authUser!.id, path.id, path.userId, path.capability, false, req.requestId);
  }
}
