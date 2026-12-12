import { Controller, Get, Param, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { miniProgramApiPath } from '../../common/http/api-paths';
import type { RequestWithId } from '../../common/http/request-id.middleware';
import { ApiErrorEnvelopeDto } from '../../common/openapi/api-envelope.dto';
import { ApiEnvelopeResponse } from '../../common/openapi/api-response.decorators';
import { AccessGuard } from '../auth/access.guard';
import { SigninSessionIdDto } from './signin.dto';
import {
  SigninMemberQueryDto,
  SigninMembersPageDto,
  SigninProgressDto,
} from './signin-progress.dto';
import { SigninProgressService } from './signin-progress.service';

@ApiTags('signin')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@ApiResponse({ status: 400, type: ApiErrorEnvelopeDto })
@ApiResponse({ status: 401, type: ApiErrorEnvelopeDto })
@ApiResponse({ status: 404, type: ApiErrorEnvelopeDto })
@Controller(miniProgramApiPath('checkin-sessions'))
export class SigninProgressController {
  constructor(private readonly progress: SigninProgressService) {}

  @Get(':id/progress')
  @ApiOperation({ summary: '发起人轮询场次最终进度，供 WebSocket 断线恢复' })
  @ApiEnvelopeResponse(200, SigninProgressDto, '场次进度')
  progressForSession(@Param() params: SigninSessionIdDto, @Req() req: RequestWithId) {
    return this.progress.progress(params.id, req.authUser!.id);
  }

  @Get(':id/members')
  @ApiOperation({ summary: '发起人分页查看应签、已签和未签成员' })
  @ApiEnvelopeResponse(200, SigninMembersPageDto, '成员签到明细')
  members(
    @Param() params: SigninSessionIdDto,
    @Query() query: SigninMemberQueryDto,
    @Req() req: RequestWithId,
  ) {
    return this.progress.members(params.id, req.authUser!.id, query);
  }
}
