import { Controller, Get, Param, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { miniProgramApiPath } from '../../common/http/api-paths';
import type { RequestWithId } from '../../common/http/request-id.middleware';
import { ApiErrorEnvelopeDto } from '../../common/openapi/api-envelope.dto';
import { ApiEnvelopeResponse } from '../../common/openapi/api-response.decorators';
import { AccessGuard } from '../auth/access.guard';
import {
  CheckinFeedQueryDto,
  CheckinFeedResponseDto,
  GroupCheckinFeedPathDto,
} from '../checkin/checkin-feed.dto';
import { CheckinFeedService } from '../checkin/checkin-feed.service';
import {
  GroupCheckinPathDto,
  GroupMemberCheckinDetailDto,
  GroupMemberCheckinPageDto,
  GroupMemberCheckinPathDto,
  GroupMemberCheckinQueryDto,
} from './group-member-checkin.dto';
import { GroupMemberCheckinService } from './group-member-checkin.service';

@ApiTags('group-member-checkins')
@ApiBearerAuth()
@ApiResponse({ status: 401, type: ApiErrorEnvelopeDto })
@ApiResponse({ status: 403, type: ApiErrorEnvelopeDto })
@ApiResponse({ status: 404, type: ApiErrorEnvelopeDto })
@ApiResponse({ status: 400, type: ApiErrorEnvelopeDto })
@UseGuards(AccessGuard)
@Controller(miniProgramApiPath('groups'))
export class GroupMemberCheckinController {
  constructor(
    private readonly checkins: GroupMemberCheckinService,
    private readonly feed: CheckinFeedService,
  ) {}

  @Get(':groupId/members/:userId/checkins')
  @ApiOperation({
    summary: 'M11-BE-01 圈主/管理员查看成员打卡列表与录音数量/时长摘要（无音频播放）',
  })
  @ApiEnvelopeResponse(200, GroupMemberCheckinPageDto, '成员打卡列表')
  list(
    @Param() params: GroupMemberCheckinPathDto,
    @Query() query: GroupMemberCheckinQueryDto,
    @Req() req: RequestWithId,
  ) {
    return this.checkins.list(req.authUser!.id, params.groupId, params.userId, query);
  }

  @Get(':groupId/checkins/today')
  @ApiOperation({ summary: '读取圈子业务日下全部任务的可见有效打卡' })
  @ApiEnvelopeResponse(200, CheckinFeedResponseDto, '圈子今日打卡')
  today(
    @Param() path: GroupCheckinFeedPathDto,
    @Query() query: CheckinFeedQueryDto,
    @Req() req: RequestWithId,
  ) {
    return this.feed.listByGroup(path.groupId, req.authUser!.id, query, true);
  }

  @Get(':groupId/checkins/feed')
  @ApiOperation({ summary: '读取圈子内全部任务的可见有效动态' })
  @ApiEnvelopeResponse(200, CheckinFeedResponseDto, '圈子动态')
  feedItems(
    @Param() path: GroupCheckinFeedPathDto,
    @Query() query: CheckinFeedQueryDto,
    @Req() req: RequestWithId,
  ) {
    return this.feed.listByGroup(path.groupId, req.authUser!.id, query, false);
  }

  @Get(':groupId/checkins/:submissionId')
  @ApiOperation({
    summary: 'M11-BE-01 圈主/管理员查看成员打卡详情与录音摘要（无音频文件 ID 或播放）',
  })
  @ApiEnvelopeResponse(200, GroupMemberCheckinDetailDto, '成员打卡详情')
  detail(@Param() params: GroupCheckinPathDto, @Req() req: RequestWithId) {
    return this.checkins.detail(req.authUser!.id, params.groupId, params.submissionId);
  }
}
