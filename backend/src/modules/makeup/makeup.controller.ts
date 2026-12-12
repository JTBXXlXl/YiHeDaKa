import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { miniProgramApiPath } from '../../common/http/api-paths';
import type { RequestWithId } from '../../common/http/request-id.middleware';
import { ApiEnvelopeResponse } from '../../common/openapi/api-response.decorators';
import { AccessGuard } from '../auth/access.guard';
import { CheckinService } from '../checkin/checkin.service';
import { MakeupService } from './makeup.service';
import { ContentSafetyDraftService } from '../content-safety/content-safety-draft.service';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { HttpStatus } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import {
  CreateMakeupRequestDto,
  MakeupActivityIdDto,
  MakeupDraftPathDto,
  MakeupPageQueryDto,
  MakeupRequestIdDto,
  MakeupReviewDraftPathDto,
  MakeupRequestPageDto,
  MakeupRequestResultDto,
  MakeupRuleResultDto,
  MakeupSubmissionResultDto,
  ReviewMakeupRequestDto,
  SubmitMakeupDto,
  UpsertMakeupRuleDto,
} from './makeup.dto';

@ApiTags('makeup')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@Controller(miniProgramApiPath('activities'))
export class MakeupActivityController {
  constructor(
    private readonly makeup: MakeupService,
    private readonly drafts: ContentSafetyDraftService,
  ) {}
  private async requestDraft(userId: string, activityId: string, draftId: string) {
    const draft = await this.drafts.detail(userId, draftId);
    if (draft.kind !== 'MAKEUP_ACTION' || draft.targetId !== activityId)
      throw new AppException(ErrorCode.RESOURCE_NOT_FOUND, '修改稿不存在', HttpStatus.NOT_FOUND);
    const snapshot = draft.snapshot as Record<string, unknown>;
    if (
      !snapshot ||
      typeof snapshot !== 'object' ||
      typeof snapshot.creationKey !== 'string' ||
      !/^[A-Za-z0-9_-]{8,80}$/.test(snapshot.creationKey)
    )
      throw new AppException(ErrorCode.CONFLICT, '修改稿内容无效', HttpStatus.CONFLICT);
    const body = plainToInstance(CreateMakeupRequestDto, {
      targetDate: snapshot.targetDate,
      reason: snapshot.reason ?? undefined,
    });
    if (validateSync(body).length)
      throw new AppException(ErrorCode.CONFLICT, '修改稿内容无效', HttpStatus.CONFLICT);
    return { draft, body, key: snapshot.creationKey };
  }
  @Post(':id/makeup-requests/drafts/:draftId/update')
  @HttpCode(200)
  @ApiOperation({ summary: '本人编辑审核失败的补卡申请' })
  async updateDraft(
    @Param() path: MakeupDraftPathDto,
    @Body() body: CreateMakeupRequestDto,
    @Req() req: RequestWithId,
  ) {
    const userId = req.authUser!.id;
    await this.makeup.getRule(path.id, userId);
    const original = await this.requestDraft(userId, path.id, path.draftId);
    await this.drafts.replaceMakeupRequest(userId, path.draftId, path.id, {
      targetDate: body.targetDate,
      reason: body.reason?.trim() || null,
      creationKey: original.key,
    });
    return this.drafts.detail(userId, path.draftId);
  }
  @Post(':id/makeup-requests/drafts/:draftId/retry')
  @HttpCode(200)
  @ApiOperation({ summary: '本人显式重试审核失败的补卡申请' })
  async retryDraft(@Param() path: MakeupDraftPathDto, @Req() req: RequestWithId) {
    const userId = req.authUser!.id;
    const { draft, body, key } = await this.requestDraft(userId, path.id, path.draftId);
    return this.makeup.request(path.id, userId, body, key, req.requestId, {
      id: draft.id,
      updatedAt: draft.updatedAt,
      expiresAt: draft.expiresAt,
    });
  }
  @Get(':id/makeup-rule')
  @ApiOperation({ summary: '读取活动补卡规则' })
  @ApiEnvelopeResponse(200, MakeupRuleResultDto, '补卡规则')
  rule(@Param() params: MakeupActivityIdDto, @Req() req: RequestWithId) {
    return this.makeup.getRule(params.id, req.authUser!.id);
  }
  @Put(':id/makeup-rule')
  @ApiOperation({ summary: '发起人设置补卡规则' })
  @ApiEnvelopeResponse(200, MakeupRuleResultDto, '补卡规则')
  upsert(
    @Param() params: MakeupActivityIdDto,
    @Body() body: UpsertMakeupRuleDto,
    @Req() req: RequestWithId,
  ) {
    return this.makeup.upsertRule(params.id, req.authUser!.id, body, req.requestId);
  }
  @Post(':id/makeup-requests')
  @HttpCode(200)
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOperation({ summary: '申请补卡' })
  @ApiEnvelopeResponse(200, MakeupRequestResultDto, '申请结果')
  request(
    @Param() params: MakeupActivityIdDto,
    @Body() body: CreateMakeupRequestDto,
    @Headers('idempotency-key') key: string | undefined,
    @Req() req: RequestWithId,
  ) {
    return this.makeup.request(params.id, req.authUser!.id, body, key ?? '', req.requestId);
  }
  @Get(':id/makeup-requests')
  @ApiOperation({ summary: '发起人查看补卡申请' })
  @ApiEnvelopeResponse(200, MakeupRequestPageDto, '申请列表')
  list(
    @Param() params: MakeupActivityIdDto,
    @Query() query: MakeupPageQueryDto,
    @Req() req: RequestWithId,
  ) {
    return this.makeup.listActivity(params.id, req.authUser!.id, query);
  }
}

@ApiTags('makeup')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@Controller(miniProgramApiPath('me'))
export class MakeupMeController {
  constructor(private readonly makeup: MakeupService) {}
  @Get('makeup-requests')
  @ApiOperation({ summary: '查看本人补卡申请' })
  @ApiEnvelopeResponse(200, MakeupRequestPageDto, '申请列表')
  list(@Query() query: MakeupPageQueryDto, @Req() req: RequestWithId) {
    return this.makeup.listOwn(req.authUser!.id, query);
  }
}

@ApiTags('makeup')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@Controller(miniProgramApiPath('makeup-requests'))
export class MakeupRequestController {
  constructor(
    private readonly makeup: MakeupService,
    private readonly checkins: CheckinService,
    private readonly drafts: ContentSafetyDraftService,
  ) {}
  private async reviewDraft(userId: string, requestId: string, draftId: string) {
    const draft = await this.drafts.detail(userId, draftId);
    if (draft.kind !== 'MAKEUP_ACTION' || draft.targetId !== requestId)
      throw new AppException(ErrorCode.RESOURCE_NOT_FOUND, '修改稿不存在', HttpStatus.NOT_FOUND);
    const snapshot = draft.snapshot as Record<string, unknown>;
    if (
      !snapshot ||
      typeof snapshot !== 'object' ||
      !['APPROVED', 'REJECTED'].includes(String(snapshot.action)) ||
      typeof snapshot.comment !== 'string' ||
      (snapshot.action === 'REJECTED' && !snapshot.comment.trim())
    )
      throw new AppException(ErrorCode.CONFLICT, '修改稿内容无效', HttpStatus.CONFLICT);
    const body = plainToInstance(ReviewMakeupRequestDto, { comment: snapshot.comment });
    if (validateSync(body).length)
      throw new AppException(ErrorCode.CONFLICT, '修改稿内容无效', HttpStatus.CONFLICT);
    return { draft, body, action: snapshot.action as 'APPROVED' | 'REJECTED' };
  }
  @Post(':id/drafts/:draftId/update')
  @HttpCode(200)
  @ApiOperation({ summary: '本人编辑审核失败的补卡审批评语' })
  async updateDraft(
    @Param() path: MakeupReviewDraftPathDto,
    @Body() body: ReviewMakeupRequestDto,
    @Req() req: RequestWithId,
  ) {
    const userId = req.authUser!.id;
    await this.makeup.assertReviewAccess(path.id, userId);
    const original = await this.reviewDraft(userId, path.id, path.draftId);
    const comment = body.comment?.trim() || '';
    if (original.action === 'REJECTED' && !comment)
      throw new AppException(ErrorCode.VALIDATION_FAILED, '补卡参数无效', HttpStatus.BAD_REQUEST);
    await this.drafts.replaceMakeupReview(userId, path.draftId, path.id, {
      action: original.action,
      comment,
    });
    return this.drafts.detail(userId, path.draftId);
  }
  @Post(':id/drafts/:draftId/retry')
  @HttpCode(200)
  @ApiOperation({ summary: '本人显式重试审核失败的补卡审批' })
  async retryDraft(@Param() path: MakeupReviewDraftPathDto, @Req() req: RequestWithId) {
    const userId = req.authUser!.id;
    const { draft, body, action } = await this.reviewDraft(userId, path.id, path.draftId);
    return this.makeup.review(path.id, userId, action, body, req.requestId, {
      id: draft.id,
      updatedAt: draft.updatedAt,
      expiresAt: draft.expiresAt,
    });
  }
  @Post(':id/approve')
  @HttpCode(200)
  @ApiOperation({ summary: '发起人审批通过补卡' })
  @ApiEnvelopeResponse(200, MakeupRequestResultDto, '申请结果')
  approve(
    @Param() params: MakeupRequestIdDto,
    @Body() body: ReviewMakeupRequestDto,
    @Req() req: RequestWithId,
  ) {
    return this.makeup.review(params.id, req.authUser!.id, 'APPROVED', body, req.requestId);
  }
  @Post(':id/reject')
  @HttpCode(200)
  @ApiOperation({ summary: '发起人驳回补卡' })
  @ApiEnvelopeResponse(200, MakeupRequestResultDto, '申请结果')
  reject(
    @Param() params: MakeupRequestIdDto,
    @Body() body: ReviewMakeupRequestDto,
    @Req() req: RequestWithId,
  ) {
    return this.makeup.review(params.id, req.authUser!.id, 'REJECTED', body, req.requestId);
  }
  @Post(':id/submission')
  @HttpCode(200)
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOperation({ summary: '按审批结果补交打卡' })
  @ApiEnvelopeResponse(200, MakeupSubmissionResultDto, '补卡结果')
  async submit(
    @Param() params: MakeupRequestIdDto,
    @Body() body: SubmitMakeupDto,
    @Headers('idempotency-key') key: string | undefined,
    @Req() req: RequestWithId,
  ) {
    const row = await this.makeup.requestForSubmission(params.id, req.authUser!.id);
    const result = await this.checkins.create(
      { activityId: row.activityId, ...body },
      req.authUser!.id,
      key ?? '',
      req.requestId,
      row.id,
    );
    return {
      requestId: row.id,
      submissionId: result.id,
      versionId: result.versionId,
      targetDate: result.targetDate,
      actualSubmittedAt: result.submittedAt,
    };
  }
}
