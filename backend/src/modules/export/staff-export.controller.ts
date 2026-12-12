import { Controller, Get, Param, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsUUID, Max, Min } from 'class-validator';
import { staffApiPath } from '../../common/http/api-paths';
import type { RequestWithId } from '../../common/http/request-id.middleware';
import { AccessGuard } from '../auth/access.guard';
import { EXPORT_PLATFORM_ROLES } from '../platform/platform-role.constants';
import { PlatformRoleService } from '../platform/platform-role.service';
import { ExportService } from './export.service';

class StaffExportQueryDto {
  @Type(() => Number) @IsInt() @Min(1) page = 1;
  @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 20;
}

class StaffExportIdDto {
  @IsUUID() id!: string;
}

@ApiTags('staff-export')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@Controller(staffApiPath('export-jobs'))
export class StaffExportController {
  constructor(
    private readonly exports: ExportService,
    private readonly roles: PlatformRoleService,
  ) {}

  @Get()
  async list(@Query() query: StaffExportQueryDto, @Req() req: RequestWithId) {
    await this.roles.requireAny(req.authUser!.id, EXPORT_PLATFORM_ROLES, '无平台导出视野权限');
    return this.exports.listPlatform(query.page, query.pageSize);
  }

  @Get(':id')
  async get(@Param() path: StaffExportIdDto, @Req() req: RequestWithId) {
    await this.roles.requireAny(req.authUser!.id, EXPORT_PLATFORM_ROLES, '无平台导出视野权限');
    return this.exports.getPlatform(path.id);
  }
}
