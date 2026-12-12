import { Body, Controller, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { miniProgramApiPath } from '../../common/http/api-paths';
import type { RequestWithId } from '../../common/http/request-id.middleware';
import { AccessGuard } from '../auth/access.guard';
import {
  ContentReportDraftPathDto,
  ContentReportPathDto,
  CreateContentReportDto,
  EditContentReportDraftDto,
  EditContentReportReviewDraftDto,
  ReportAction,
  ReportDecision,
  ReportReason,
  ReviewContentReportDto,
} from './content-report.dto';
import { ContentReportService } from './content-report.service';
import { ContentSafetyDraftService } from '../content-safety/content-safety-draft.service';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { HttpStatus } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';

@ApiTags('content-reports')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@Controller(miniProgramApiPath('content-reports'))
export class ContentReportController {
  constructor(
    private readonly reports: ContentReportService,
    private readonly drafts: ContentSafetyDraftService,
  ) {}

  private async reportDraft(userId: string, targetId: string, draftId: string) {
    const draft = await this.drafts.detail(userId, draftId);
    if (draft.kind !== 'REPORT_ACTION' || draft.targetId !== targetId)
      throw new AppException(ErrorCode.RESOURCE_NOT_FOUND, '修改稿不存在', HttpStatus.NOT_FOUND);
    const snapshot = draft.snapshot as Record<string, unknown>;
    if (!snapshot || typeof snapshot !== 'object' || snapshot.targetId !== targetId)
      throw new AppException(ErrorCode.CONFLICT, '修改稿内容无效', HttpStatus.CONFLICT);
    const body = plainToInstance(CreateContentReportDto, snapshot);
    if (
      validateSync(body).length ||
      (body.reason === ReportReason.OTHER && !body.description?.trim())
    )
      throw new AppException(ErrorCode.CONFLICT, '修改稿内容无效', HttpStatus.CONFLICT);
    return { draft, body };
  }

  private async reviewDraft(userId: string, reportId: string, draftId: string) {
    const draft = await this.drafts.detail(userId, draftId);
    if (draft.kind !== 'REPORT_ACTION' || draft.targetId !== reportId)
      throw new AppException(ErrorCode.RESOURCE_NOT_FOUND, '修改稿不存在', HttpStatus.NOT_FOUND);
    const snapshot = draft.snapshot as Record<string, unknown>;
    if (!snapshot || snapshot.operation !== 'REVIEW')
      throw new AppException(ErrorCode.CONFLICT, '修改稿内容无效', HttpStatus.CONFLICT);
    const body = plainToInstance(ReviewContentReportDto, snapshot);
    if (
      validateSync(body).length ||
      (body.status === ReportDecision.IN_REVIEW && body.action) ||
      (body.status !== ReportDecision.IN_REVIEW && !body.action) ||
      (body.status === ReportDecision.REJECTED && body.action !== ReportAction.NO_ACTION)
    )
      throw new AppException(ErrorCode.CONFLICT, '修改稿内容无效', HttpStatus.CONFLICT);
    return { draft, body };
  }

  @Post(':id/review/drafts/:draftId/update')
  async updateReviewDraft(
    @Param() path: ContentReportDraftPathDto,
    @Body() edit: EditContentReportReviewDraftDto,
    @Req() req: RequestWithId,
  ) {
    const userId = req.authUser!.id;
    const { draft, body } = await this.reviewDraft(userId, path.id, path.draftId);
    await this.reports.assertCanReviewReport(path.id, userId, body.status);
    await this.drafts.replaceReportReview(userId, draft.id, path.id, draft.updatedAt, {
      operation: 'REVIEW',
      status: body.status,
      action: body.action,
      resolution: edit.resolution?.trim() || undefined,
    });
    return this.drafts.detail(userId, draft.id);
  }

  @Post(':id/review/drafts/:draftId/retry')
  async retryReviewDraft(@Param() path: ContentReportDraftPathDto, @Req() req: RequestWithId) {
    const userId = req.authUser!.id;
    const { draft, body } = await this.reviewDraft(userId, path.id, path.draftId);
    return this.reports.review(path.id, userId, body, req.requestId, {
      id: draft.id,
      updatedAt: draft.updatedAt,
      expiresAt: draft.expiresAt,
    });
  }

  @Post(':id/drafts/:draftId/update')
  async updateDraft(
    @Param() path: ContentReportDraftPathDto,
    @Body() body: EditContentReportDraftDto,
    @Req() req: RequestWithId,
  ) {
    const userId = req.authUser!.id;
    const original = await this.reportDraft(userId, path.id, path.draftId);
    const updated = {
      ...original.body,
      reason: body.reason,
      description: body.description?.trim() || undefined,
    };
    if (updated.reason === ReportReason.OTHER && !updated.description)
      throw new AppException(
        ErrorCode.VALIDATION_FAILED,
        '其他原因须填写说明',
        HttpStatus.BAD_REQUEST,
      );
    await this.reports.assertCanReport(userId, updated);
    await this.drafts.replaceReportCreate(userId, path.draftId, path.id, updated);
    return this.drafts.detail(userId, path.draftId);
  }

  @Post(':id/drafts/:draftId/retry')
  async retryDraft(@Param() path: ContentReportDraftPathDto, @Req() req: RequestWithId) {
    const userId = req.authUser!.id;
    const { draft, body } = await this.reportDraft(userId, path.id, path.draftId);
    return this.reports.create(userId, body, req.requestId, {
      id: draft.id,
      updatedAt: draft.updatedAt,
      expiresAt: draft.expiresAt,
    });
  }

  @Post()
  create(@Body() body: CreateContentReportDto, @Req() req: RequestWithId) {
    return this.reports.create(req.authUser!.id, body, req.requestId);
  }

  @Get('mine')
  mine(@Req() req: RequestWithId) {
    return this.reports.mine(req.authUser!.id);
  }

  @Get('activity/:id')
  list(@Param() path: ContentReportPathDto, @Req() req: RequestWithId) {
    return this.reports.list(path.id, req.authUser!.id);
  }

  @Post(':id/review')
  review(
    @Param() path: ContentReportPathDto,
    @Body() body: ReviewContentReportDto,
    @Req() req: RequestWithId,
  ) {
    return this.reports.review(path.id, req.authUser!.id, body, req.requestId);
  }
}
