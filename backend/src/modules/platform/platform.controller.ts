import { Body, Controller, Delete, Get, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { miniProgramApiPath, staffApiPath } from '../../common/http/api-paths';
import type { RequestWithId } from '../../common/http/request-id.middleware';
import { AccessGuard } from '../auth/access.guard';
import { PlatformRoleMutationDto } from './platform.dto';
import { PlatformRoleService } from './platform-role.service';

@ApiTags('platform-roles')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@Controller(miniProgramApiPath('me/platform-roles'))
export class MePlatformRolesController {
  constructor(private readonly roles: PlatformRoleService) {}

  @Get()
  async list(@Req() req: RequestWithId) {
    const roles = await this.roles.listRoles(req.authUser!.id);
    return {
      roles,
      capabilities: {
        // Feedback HTTP APIs retired and FeedbackModule is not mounted; never advertise staff UI.
        moderation: roles.some((r) => r === 'PLATFORM_MODERATOR' || r === 'PLATFORM_SUPER'),
        helpWrite: roles.includes('PLATFORM_SUPER'),
        exportPlatform: roles.includes('PLATFORM_SUPER'),
        roleAdmin: roles.includes('PLATFORM_SUPER'),
        platformOpsEntry: roles.length > 0,
      },
    };
  }
}

@ApiTags('staff-platform-roles')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@Controller(staffApiPath('platform-roles'))
export class StaffPlatformRolesController {
  constructor(private readonly roles: PlatformRoleService) {}

  @Post('grant')
  grant(@Body() body: PlatformRoleMutationDto, @Req() req: RequestWithId) {
    return this.roles.grant(req.authUser!.id, body.userId, body.role, req.requestId);
  }

  @Delete('revoke')
  revoke(@Body() body: PlatformRoleMutationDto, @Req() req: RequestWithId) {
    return this.roles.revoke(req.authUser!.id, body.userId, body.role, req.requestId);
  }
}
