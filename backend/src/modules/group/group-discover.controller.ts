import { Controller, Get, Param, Query, Req, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { miniProgramApiPath } from '../../common/http/api-paths';
import { ApiEnvelopeResponse } from '../../common/openapi/api-response.decorators';
import type { RequestWithId } from '../../common/http/request-id.middleware';
import { OptionalAccessGuard } from '../auth/access.guard';
import { GroupDto, GroupIdDto, GroupListPageDto, GroupSearchQueryDto } from './group.dto';
import { GroupService } from './group.service';
import { CompletionLeaderboardService } from './completion-leaderboard.service';
import { CompletionLeaderboardQueryDto, CompletionLeaderboardPageDto } from './completion-leaderboard.dto';
import { CheckinFeedService } from '../checkin/checkin-feed.service';
import { CheckinFeedQueryDto, CheckinFeedResponseDto } from '../checkin/checkin-feed.dto';

@ApiTags('groups')
@Controller(miniProgramApiPath('groups'))
export class GroupDiscoverController {
  constructor(private readonly groups: GroupService, private readonly leaderboard: CompletionLeaderboardService, private readonly feed: CheckinFeedService) {}

  @Get('discover/:id/completion-leaderboard')
  @ApiOperation({ summary: '游客查看可发现圈子的公开完成排行' })
  @ApiEnvelopeResponse(200, CompletionLeaderboardPageDto, '公开完成排行')
  publicLeaderboard(@Param() params: GroupIdDto, @Query() query: CompletionLeaderboardQueryDto) {
    return this.leaderboard.list(null, params.id, query);
  }

  @Get('discover/:id/checkins/today')
  @ApiOperation({ summary: '游客查看可发现圈子的只读动态摘要' })
  @ApiEnvelopeResponse(200, CheckinFeedResponseDto, '只读动态摘要')
  publicToday(@Param() params: GroupIdDto, @Query() query: CheckinFeedQueryDto) {
    return this.feed.listByGroup(params.id, null, query, true);
  }

  @Get('discover/:id/checkins/feed')
  @ApiOperation({ summary: '游客查看可发现圈子的只读动态摘要' })
  @ApiEnvelopeResponse(200, CheckinFeedResponseDto, '只读动态摘要')
  publicFeed(@Param() params: GroupIdDto, @Query() query: CheckinFeedQueryDto) {
    return this.feed.listByGroup(params.id, null, query, false);
  }

  @Get('discover')
  @ApiOperation({ summary: '游客浏览可发现圈子' })
  @ApiEnvelopeResponse(200, GroupListPageDto, '可发现圈子')
  discover(@Query() page: GroupSearchQueryDto) {
    return this.groups.search(null, page);
  }

  @Get('discover/:id')
  @ApiOperation({ summary: '游客查看可发现圈子的公开摘要' })
  @ApiEnvelopeResponse(200, GroupDto, '圈子公开摘要')
  discoverDetail(@Param() params: GroupIdDto) {
    return this.groups.get('00000000-0000-0000-0000-000000000000', params.id);
  }

  @Get('search')
  @UseGuards(OptionalAccessGuard)
  @ApiOperation({ summary: '搜索可发现圈子；游客可浏览，登录用户附带自身成员状态' })
  @ApiEnvelopeResponse(200, GroupListPageDto, '搜索结果')
  search(@Query() page: GroupSearchQueryDto, @Req() req: RequestWithId) {
    return this.groups.search(req.authUser?.id ?? null, page);
  }
}
