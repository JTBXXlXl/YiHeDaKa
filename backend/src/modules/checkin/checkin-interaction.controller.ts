import {
  Body,
  Controller,
  Delete,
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
import {
  InteractionContentDto,
  InteractionDeleteDto,
  InteractionDetailDto,
  InteractionDraftPathDto,
  InteractionItemPathDto,
  InteractionPathDto,
  InteractionRecordDto,
} from './checkin-interaction.dto';
import { CheckinInteractionService } from './checkin-interaction.service';
import { ContentSafetyDraftService } from '../content-safety/content-safety-draft.service';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { HttpStatus } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';

@ApiTags('checkin-interactions')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@Controller(miniProgramApiPath('checkins'))
export class CheckinInteractionController {
  constructor(
    private readonly interactions: CheckinInteractionService,
    private readonly drafts: ContentSafetyDraftService,
  ) {}

  private async interactionDraft(userId: string, id: string, draftId: string) {
    const draft = await this.drafts.detail(userId, draftId);
    if (draft.kind !== 'INTERACTION' || draft.targetId !== id)
      throw new AppException(ErrorCode.RESOURCE_NOT_FOUND, '修改稿不存在', HttpStatus.NOT_FOUND);
    const snapshot = draft.snapshot as Record<string, unknown>;
    if (
      !snapshot ||
      typeof snapshot !== 'object' ||
      !['comment', 'review'].includes(String(snapshot.kind))
    )
      throw new AppException(ErrorCode.CONFLICT, '修改稿内容无效', HttpStatus.CONFLICT);
    const body = plainToInstance(InteractionContentDto, {
      content: snapshot.content,
      parentId: snapshot.parentId ?? undefined,
      fileIds: snapshot.fileIds,
      batchId: snapshot.batchId ?? undefined,
    });
    if (validateSync(body).length)
      throw new AppException(ErrorCode.CONFLICT, '修改稿内容无效', HttpStatus.CONFLICT);
    return { draft, body, kind: snapshot.kind as 'comment' | 'review' };
  }

  @Get(':id/interactions/failed')
  @ApiOperation({ summary: '本人查看本条打卡下未发出的互动' })
  async failed(@Param() path: InteractionPathDto, @Req() req: RequestWithId) {
    await this.interactions.assertReadable(path.id, req.authUser!.id);
    return this.drafts.listInteraction(req.authUser!.id, path.id);
  }

  @Post(':id/interactions/drafts/:draftId/update')
  @HttpCode(200)
  @ApiOperation({ summary: '本人编辑未发出的互动' })
  async updateDraft(
    @Param() path: InteractionDraftPathDto,
    @Body() body: InteractionContentDto,
    @Req() req: RequestWithId,
  ) {
    const userId = req.authUser!.id;
    await this.interactions.assertReadable(path.id, userId);
    const original = await this.interactionDraft(userId, path.id, path.draftId);
    await this.drafts.replaceInteraction(userId, path.draftId, path.id, {
      kind: original.kind,
      content: body.content,
      parentId: original.body.parentId ?? null,
      fileIds: body.fileIds ?? [],
      batchId: body.batchId ?? null,
    });
    return this.drafts.detail(userId, path.draftId);
  }

  @Post(':id/interactions/drafts/:draftId/retry')
  @HttpCode(200)
  @ApiOperation({ summary: '本人显式重试未发出的互动' })
  async retryDraft(@Param() path: InteractionDraftPathDto, @Req() req: RequestWithId) {
    const userId = req.authUser!.id;
    const { draft, body, kind } = await this.interactionDraft(userId, path.id, path.draftId);
    return this.interactions.create(
      path.id,
      userId,
      kind,
      body.content,
      draft.requestKey,
      req.requestId,
      body.parentId,
      body.fileIds,
      body.batchId,
      { id: draft.id, updatedAt: draft.updatedAt, expiresAt: draft.expiresAt },
    );
  }

  @Get(':id/interactions')
  @ApiOperation({ summary: '读取有效打卡的赞、评论与圈主点评' })
  @ApiEnvelopeResponse(200, InteractionDetailDto, '互动详情')
  detail(@Param() path: InteractionPathDto, @Req() req: RequestWithId) {
    return this.interactions.detail(path.id, req.authUser!.id);
  }

  @Put(':id/like')
  @ApiOperation({ summary: '幂等设置点赞' })
  like(@Param() path: InteractionPathDto, @Req() req: RequestWithId) {
    return this.interactions.like(path.id, req.authUser!.id, true, req.requestId);
  }

  @Delete(':id/like')
  @ApiOperation({ summary: '幂等取消点赞' })
  unlike(@Param() path: InteractionPathDto, @Req() req: RequestWithId) {
    return this.interactions.like(path.id, req.authUser!.id, false, req.requestId);
  }

  @Post(':id/comments')
  @HttpCode(200)
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOperation({ summary: '提交评论' })
  @ApiEnvelopeResponse(200, InteractionRecordDto, '评论')
  comment(
    @Param() path: InteractionPathDto,
    @Body() body: InteractionContentDto,
    @Headers('idempotency-key') key: string | undefined,
    @Req() req: RequestWithId,
  ) {
    return this.interactions.create(
      path.id,
      req.authUser!.id,
      'comment',
      body.content,
      key ?? '',
      req.requestId,
      body.parentId,
      body.fileIds,
      body.batchId,
    );
  }

  @Get(':id/comments')
  @ApiOperation({ summary: '分页读取评论及二级回复' })
  comments(
    @Param() path: InteractionPathDto,
    @Req() req: RequestWithId,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.interactions.listComments(
      path.id,
      req.authUser!.id,
      Number(page ?? 1),
      Number(pageSize ?? 20),
    );
  }

  @Post(':id/comments/:itemId/replies')
  @HttpCode(200)
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOperation({ summary: '回复评论，按顶级评论展示两级' })
  reply(
    @Param() path: InteractionItemPathDto,
    @Body() body: InteractionContentDto,
    @Headers('idempotency-key') key: string | undefined,
    @Req() req: RequestWithId,
  ) {
    return this.interactions.create(
      path.id,
      req.authUser!.id,
      'comment',
      body.content,
      key ?? '',
      req.requestId,
      path.itemId,
      body.fileIds,
      body.batchId,
    );
  }

  @Delete(':id/comments/:itemId')
  @ApiOperation({ summary: '作者删除评论或圈管理审核删除' })
  deleteComment(
    @Param() path: InteractionItemPathDto,
    @Body() body: InteractionDeleteDto,
    @Req() req: RequestWithId,
  ) {
    return this.interactions.remove(
      path.id,
      path.itemId,
      req.authUser!.id,
      'comment',
      body?.reason,
      req.requestId,
    );
  }

  @Get(':id/reviews')
  @ApiOperation({ summary: '分页读取圈主点评' })
  reviews(
    @Param() path: InteractionPathDto,
    @Req() req: RequestWithId,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.interactions.listReviews(
      path.id,
      req.authUser!.id,
      Number(page ?? 1),
      Number(pageSize ?? 20),
    );
  }

  @Post(':id/reviews')
  @HttpCode(200)
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOperation({ summary: '圈主或管理员提交点评' })
  @ApiEnvelopeResponse(200, InteractionRecordDto, '点评')
  review(
    @Param() path: InteractionPathDto,
    @Body() body: InteractionContentDto,
    @Headers('idempotency-key') key: string | undefined,
    @Req() req: RequestWithId,
  ) {
    return this.interactions.create(
      path.id,
      req.authUser!.id,
      'review',
      body.content,
      key ?? '',
      req.requestId,
      undefined,
      body.fileIds,
      body.batchId,
    );
  }

  @Delete(':id/reviews/:itemId')
  @ApiOperation({ summary: '圈主或管理员撤回点评' })
  deleteReview(
    @Param() path: InteractionItemPathDto,
    @Body() body: InteractionDeleteDto,
    @Req() req: RequestWithId,
  ) {
    return this.interactions.remove(
      path.id,
      path.itemId,
      req.authUser!.id,
      'review',
      body?.reason,
      req.requestId,
    );
  }
}
