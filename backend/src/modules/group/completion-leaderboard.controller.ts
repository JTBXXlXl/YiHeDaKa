import { Controller, Get, Param, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { miniProgramApiPath } from '../../common/http/api-paths';
import type { RequestWithId } from '../../common/http/request-id.middleware';
import { AccessGuard } from '../auth/access.guard';
import { ApiEnvelopeResponse } from '../../common/openapi/api-response.decorators';
import { GroupIdDto } from './group.dto';
import {
  CompletionLeaderboardPageDto,
  CompletionLeaderboardQueryDto,
} from './completion-leaderboard.dto';
import { CompletionLeaderboardService } from './completion-leaderboard.service';

@ApiTags('completion-leaderboard')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@Controller(miniProgramApiPath('groups'))
export class CompletionLeaderboardController {
  constructor(private readonly leaderboard: CompletionLeaderboardService) {}

  @Get(':id/completion-leaderboard')
  @ApiOperation({ summary: 'M14 新版任务/计划/圈子完成排行榜；保留 M10 旧榜' })
  @ApiEnvelopeResponse(200, CompletionLeaderboardPageDto, '完成排行榜')
  list(
    @Param() path: GroupIdDto,
    @Query() query: CompletionLeaderboardQueryDto,
    @Req() req: RequestWithId,
  ) {
    return this.leaderboard.list(req.authUser!.id, path.id, query);
  }
}
