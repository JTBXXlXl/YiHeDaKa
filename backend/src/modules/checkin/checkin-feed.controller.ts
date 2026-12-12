import { Controller, Get, Param, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { miniProgramApiPath } from '../../common/http/api-paths';
import type { RequestWithId } from '../../common/http/request-id.middleware';
import { ApiEnvelopeResponse } from '../../common/openapi/api-response.decorators';
import { AccessGuard } from '../auth/access.guard';
import { CheckinFeedPathDto, CheckinFeedQueryDto, CheckinFeedResponseDto } from './checkin-feed.dto';
import { CheckinFeedService } from './checkin-feed.service';

@ApiTags('checkin-feed')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@Controller(miniProgramApiPath('activities'))
export class CheckinFeedController {
  constructor(private readonly feed: CheckinFeedService) {}

  @Get(':activityId/checkins/today')
  @ApiOperation({ summary: '读取任务业务日的可见有效打卡' })
  @ApiEnvelopeResponse(200, CheckinFeedResponseDto, '今日打卡')
  today(@Param() path: CheckinFeedPathDto, @Query() query: CheckinFeedQueryDto, @Req() req: RequestWithId) {
    return this.feed.list(path.activityId, req.authUser!.id, query, true);
  }

  @Get(':activityId/checkins/feed')
  @ApiOperation({ summary: '读取任务的可见有效动态' })
  @ApiEnvelopeResponse(200, CheckinFeedResponseDto, '任务动态')
  feedItems(@Param() path: CheckinFeedPathDto, @Query() query: CheckinFeedQueryDto, @Req() req: RequestWithId) {
    return this.feed.list(path.activityId, req.authUser!.id, query, false);
  }
}
