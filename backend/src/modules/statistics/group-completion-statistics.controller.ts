import { Controller, Get, Param, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { miniProgramApiPath } from '../../common/http/api-paths';
import type { RequestWithId } from '../../common/http/request-id.middleware';
import { ApiEnvelopeResponse } from '../../common/openapi/api-response.decorators';
import { AccessGuard } from '../auth/access.guard';
import { SummaryIdDto } from './summary.dto';
import {
  GroupCompletionStatsPageDto,
  GroupCompletionStatsQueryDto,
} from './group-completion-statistics.dto';
import { GroupCompletionStatisticsService } from './group-completion-statistics.service';

@ApiTags('group-completion-statistics')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@Controller(miniProgramApiPath('groups'))
export class GroupCompletionStatisticsController {
  constructor(private readonly statistics: GroupCompletionStatisticsService) {}

  @Get(':id/completion-statistics')
  @ApiOperation({ summary: '圈主或管理员按任务、计划、成员、分组查看完成统计' })
  @ApiEnvelopeResponse(200, GroupCompletionStatsPageDto, '完成统计')
  get(
    @Param() path: SummaryIdDto,
    @Query() query: GroupCompletionStatsQueryDto,
    @Req() req: RequestWithId,
  ) {
    return this.statistics.query(req.authUser!.id, path.id, query);
  }
}
