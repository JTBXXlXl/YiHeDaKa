import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';
import { miniProgramApiPath } from '../../common/http/api-paths';
import type { RequestWithId } from '../../common/http/request-id.middleware';
import { ApiEnvelopeResponse } from '../../common/openapi/api-response.decorators';
import { AccessGuard } from '../auth/access.guard';
import { CheckinService } from './checkin.service';
import {
  CheckinIdDto,
  CheckinReasonDto,
  CheckinResultDto,
  CreateCheckinDto,
  EditCheckinDto,
} from './checkin.dto';
import { CheckinLifecycleService } from './checkin-lifecycle.service';

class CheckinDraftPathDto extends CheckinIdDto {
  @IsUUID() draftId!: string;
}

class CheckinSubmissionDraftPathDto {
  @IsUUID() activityId!: string;
  @IsUUID() draftId!: string;
}

@ApiTags('checkins')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@Controller(miniProgramApiPath('checkins'))
export class CheckinController {
  constructor(
    private readonly checkins: CheckinService,
    private readonly lifecycle: CheckinLifecycleService,
  ) {}

  @Post()
  @HttpCode(200)
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOperation({ summary: '创建打卡记录及首个内容版本' })
  @ApiEnvelopeResponse(200, CheckinResultDto, '打卡结果')
  create(
    @Body() body: CreateCheckinDto,
    @Headers('idempotency-key') key: string | undefined,
    @Req() request: RequestWithId,
  ) {
    return this.checkins.create(body, request.authUser!.id, key ?? '', request.requestId);
  }

  @Post('activity/:activityId/drafts/:draftId/update')
  @HttpCode(200)
  updateSubmissionDraft(
    @Param() path: CheckinSubmissionDraftPathDto,
    @Body() body: CreateCheckinDto,
    @Req() request: RequestWithId,
  ) {
    return this.checkins.updateSubmissionDraft(
      request.authUser!.id,
      path.activityId,
      path.draftId,
      body,
    );
  }

  @Post('activity/:activityId/drafts/:draftId/retry')
  @HttpCode(200)
  retrySubmissionDraft(
    @Param() path: CheckinSubmissionDraftPathDto,
    @Req() request: RequestWithId,
  ) {
    return this.checkins.retrySubmissionDraft(
      request.authUser!.id,
      path.activityId,
      path.draftId,
      request.requestId,
    );
  }

  @Get(':id/location')
  @ApiOperation({ summary: '按提交对象权限读取位置快照' })
  location(@Param() params: CheckinIdDto, @Req() request: RequestWithId) {
    return this.checkins.location(params.id, request.authUser!.id);
  }

  @Post(':id/versions')
  @HttpCode(200)
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOperation({ summary: '在 24 小时内创建新的打卡内容版本' })
  edit(
    @Param() params: CheckinIdDto,
    @Body() body: EditCheckinDto,
    @Headers('idempotency-key') key: string | undefined,
    @Req() request: RequestWithId,
  ) {
    return this.lifecycle.edit(params.id, request.authUser!.id, key ?? '', body, request.requestId);
  }

  @Post(':id/version-drafts/:draftId/update')
  @HttpCode(200)
  updateEditDraft(
    @Param() path: CheckinDraftPathDto,
    @Body() body: EditCheckinDto,
    @Req() request: RequestWithId,
  ) {
    return this.lifecycle.updateEditDraft(path.id, request.authUser!.id, path.draftId, body);
  }

  @Post(':id/version-drafts/:draftId/retry')
  @HttpCode(200)
  retryEditDraft(@Param() path: CheckinDraftPathDto, @Req() request: RequestWithId) {
    return this.lifecycle.retryEditDraft(
      path.id,
      request.authUser!.id,
      path.draftId,
      request.requestId,
    );
  }

  @Delete(':id')
  @HttpCode(200)
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOperation({ summary: '软删除本人打卡记录' })
  remove(
    @Param() params: CheckinIdDto,
    @Body() body: CheckinReasonDto,
    @Headers('idempotency-key') key: string | undefined,
    @Req() request: RequestWithId,
  ) {
    return this.lifecycle.changeStatus(
      params.id,
      request.authUser!.id,
      key ?? '',
      'DELETE',
      body ?? {},
      request.requestId,
    );
  }

  @Post(':id/restore')
  @HttpCode(200)
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOperation({ summary: '删除后 7 天内恢复本人记录' })
  restore(
    @Param() params: CheckinIdDto,
    @Body() body: CheckinReasonDto,
    @Headers('idempotency-key') key: string | undefined,
    @Req() request: RequestWithId,
  ) {
    return this.lifecycle.changeStatus(
      params.id,
      request.authUser!.id,
      key ?? '',
      'RESTORE',
      body ?? {},
      request.requestId,
    );
  }

  @Post(':id/void')
  @HttpCode(200)
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOperation({ summary: '活动发起人作废有效记录，必须填写原因' })
  void(
    @Param() params: CheckinIdDto,
    @Body() body: CheckinReasonDto,
    @Headers('idempotency-key') key: string | undefined,
    @Req() request: RequestWithId,
  ) {
    return this.lifecycle.changeStatus(
      params.id,
      request.authUser!.id,
      key ?? '',
      'VOID',
      body ?? {},
      request.requestId,
    );
  }

  @Post(':id/status-drafts/:draftId/update')
  @HttpCode(200)
  updateStatusDraft(
    @Param() path: CheckinDraftPathDto,
    @Body() body: CheckinReasonDto,
    @Req() request: RequestWithId,
  ) {
    return this.lifecycle.updateStatusDraft(path.id, request.authUser!.id, path.draftId, body);
  }

  @Post(':id/status-drafts/:draftId/retry')
  @HttpCode(200)
  retryStatusDraft(@Param() path: CheckinDraftPathDto, @Req() request: RequestWithId) {
    return this.lifecycle.retryStatusDraft(
      path.id,
      request.authUser!.id,
      path.draftId,
      request.requestId,
    );
  }
}
