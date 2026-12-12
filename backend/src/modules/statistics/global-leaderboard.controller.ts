import { Body, Controller, Get, Put, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { miniProgramApiPath } from '../../common/http/api-paths';
import { ApiEnvelopeResponse } from '../../common/openapi/api-response.decorators';
import { ApiErrorEnvelopeDto } from '../../common/openapi/api-envelope.dto';
import type { RequestWithId } from '../../common/http/request-id.middleware';
import { AccessGuard } from '../auth/access.guard';
import {
  GlobalLeaderboardPageDto,
  GlobalLeaderboardQueryDto,
  GlobalParticipationDto,
  GlobalParticipationUpdateDto,
} from './global-leaderboard.dto';
import { GlobalLeaderboardService } from './global-leaderboard.service';

@ApiTags('leaderboards')
@ApiBearerAuth()
@ApiResponse({ status: 401, type: ApiErrorEnvelopeDto, description: 'SESSION_INVALID' })
@ApiResponse({ status: 400, type: ApiErrorEnvelopeDto, description: 'VALIDATION_FAILED' })
@UseGuards(AccessGuard)
@Controller(miniProgramApiPath('leaderboards'))
export class GlobalLeaderboardController {
  constructor(private readonly leaderboards: GlobalLeaderboardService) {}

  @Get('global/participation')
  @ApiOperation({ summary: '查询本人全站榜参与状态；默认关闭' })
  @ApiEnvelopeResponse(200, GlobalParticipationDto, '参与状态')
  participation(@Req() req: RequestWithId) {
    return this.leaderboards.participation(req.authUser!.id);
  }

  @Put('global/participation')
  @ApiOperation({ summary: '本人主动开启或关闭全站榜参与；重复设置不重复审计' })
  @ApiEnvelopeResponse(200, GlobalParticipationDto, '参与状态')
  setParticipation(@Body() body: GlobalParticipationUpdateDto, @Req() req: RequestWithId) {
    return this.leaderboards.setParticipation(req.authUser!.id, body.enabled, req.requestId);
  }

  @Get('global')
  @ApiOperation({ summary: '全站周／月排行；仅展示主动参与且状态有效的用户' })
  @ApiEnvelopeResponse(200, GlobalLeaderboardPageDto, '全站榜分页')
  list(@Query() query: GlobalLeaderboardQueryDto) {
    return this.leaderboards.list(query);
  }
}
