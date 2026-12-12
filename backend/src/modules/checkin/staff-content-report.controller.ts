import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, Max, Min } from 'class-validator';
import { staffApiPath } from '../../common/http/api-paths';
import type { RequestWithId } from '../../common/http/request-id.middleware';
import { AccessGuard } from '../auth/access.guard';
import { ContentReportService } from './content-report.service';

class StaffReportQueryDto {
  @Type(() => Number) @IsInt() @Min(1) page = 1;
  @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 20;
}

@ApiTags('staff-content-reports')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@Controller(staffApiPath('content-reports'))
export class StaffContentReportController {
  constructor(private readonly reports: ContentReportService) {}

  @Get()
  list(@Query() query: StaffReportQueryDto, @Req() req: RequestWithId) {
    return this.reports.listPlatform(req.authUser!.id, query.page, query.pageSize);
  }
}
