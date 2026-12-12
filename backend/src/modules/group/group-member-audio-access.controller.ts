import { Controller, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { miniProgramApiPath } from '../../common/http/api-paths';
import type { RequestWithId } from '../../common/http/request-id.middleware';
import { ApiErrorEnvelopeDto } from '../../common/openapi/api-envelope.dto';
import { ApiEnvelopeResponse } from '../../common/openapi/api-response.decorators';
import { AccessGuard } from '../auth/access.guard';
import {
  GroupMemberAudioAccessDto,
  GroupMemberAudioAccessPathDto,
} from './group-member-audio-access.dto';
import { GroupMemberAudioAccessService } from './group-member-audio-access.service';

@ApiTags('group-member-checkins')
@ApiBearerAuth()
@ApiResponse({ status: 401, type: ApiErrorEnvelopeDto })
@ApiResponse({ status: 403, type: ApiErrorEnvelopeDto })
@ApiResponse({ status: 404, type: ApiErrorEnvelopeDto })
@ApiResponse({ status: 409, type: ApiErrorEnvelopeDto })
@UseGuards(AccessGuard)
@Controller(miniProgramApiPath('groups'))
export class GroupMemberAudioAccessController {
  constructor(private readonly access: GroupMemberAudioAccessService) {}

  @Post(':groupId/checkins/:submissionId/audio/:fileId/access')
  @HttpCode(200)
  @ApiOperation({
    summary: '圈主/管理员为本群成员当前有效打卡录音申请 60 秒预览地址，并记管理审计',
  })
  @ApiEnvelopeResponse(200, GroupMemberAudioAccessDto, '短期预览地址')
  grant(@Param() path: GroupMemberAudioAccessPathDto, @Req() req: RequestWithId) {
    return this.access.grant(
      req.authUser!.id,
      path.groupId,
      path.submissionId,
      path.fileId,
      req.requestId,
    );
  }
}
