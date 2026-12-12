import {
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { plainToInstance } from 'class-transformer';
import { IsUUID, validateSync } from 'class-validator';
import { ContentSafetyDraftService } from '../content-safety/content-safety-draft.service';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { miniProgramApiPath } from '../../common/http/api-paths';
import type { RequestWithId } from '../../common/http/request-id.middleware';
import {
  ApiEnvelopeResponse,
  ApiErrorResponse,
} from '../../common/openapi/api-response.decorators';
import { AccessGuard } from '../auth/access.guard';
import { StorageGateway } from './storage.gateway';
import {
  CreateUploadSessionDto,
  UploadSessionIdDto,
  UploadSessionResponseDto,
  VideoPartParamsDto,
} from './upload.dto';
import { UploadService } from './upload.service';

class UploadDraftPathDto {
  @IsUUID() draftId!: string;
}

const hiddenDraft = () =>
  new AppException(ErrorCode.RESOURCE_NOT_FOUND, '上传意图不存在', HttpStatus.NOT_FOUND);

@ApiTags('uploads')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@Controller(miniProgramApiPath('uploads'))
export class UploadController {
  constructor(
    private readonly uploads: UploadService,
    private readonly storage: StorageGateway,
    private readonly drafts: ContentSafetyDraftService,
  ) {}

  private async uploadDraft(userId: string, draftId: string) {
    const draft = await this.drafts.detail(userId, draftId);
    if (draft.kind !== 'UPLOAD_INTENT') throw hiddenDraft();
    const snapshot = draft.snapshot;
    if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) throw hiddenDraft();
    const values = snapshot as Record<string, unknown>;
    const key = values.requestKey;
    if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{8,80}$/.test(key)) throw hiddenDraft();
    if (draft.targetId !== (values.activityId ?? null)) throw hiddenDraft();
    return { draft, key };
  }

  @Post('sessions')
  @HttpCode(200)
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOperation({ summary: '创建上传会话并获取单对象短期凭证' })
  @ApiEnvelopeResponse(200, UploadSessionResponseDto, '上传会话')
  @ApiErrorResponse(400, ErrorCode.VALIDATION_FAILED, '文件类型或大小不合法')
  @ApiErrorResponse(409, ErrorCode.CONFLICT, '幂等键或批次数量冲突')
  create(
    @Body() body: CreateUploadSessionDto,
    @Headers('idempotency-key') key: string | undefined,
    @Req() request: RequestWithId,
  ) {
    return this.uploads.create(body, request.authUser!.id, key ?? '', request.requestId);
  }

  @Post('drafts/:draftId/update')
  @HttpCode(200)
  async editDraft(
    @Param() path: UploadDraftPathDto,
    @Body() body: CreateUploadSessionDto,
    @Req() request: RequestWithId,
  ) {
    const userId = request.authUser!.id;
    const { draft, key } = await this.uploadDraft(userId, path.draftId);
    if (draft.targetId !== (body.activityId ?? null)) throw hiddenDraft();
    await this.uploads.assertCanStart(body, userId);
    await this.drafts.replaceUploadIntent(userId, path.draftId, draft.targetId, {
      ...body,
      requestKey: key,
    });
    return this.drafts.detail(userId, path.draftId);
  }

  @Post('drafts/:draftId/retry')
  @HttpCode(200)
  async retryDraft(@Param() path: UploadDraftPathDto, @Req() request: RequestWithId) {
    const userId = request.authUser!.id;
    const { draft, key } = await this.uploadDraft(userId, path.draftId);
    const values = { ...(draft.snapshot as Record<string, unknown>) };
    delete values.requestKey;
    if (Object.values(values).some((value) => value === null)) throw hiddenDraft();
    const body = plainToInstance(CreateUploadSessionDto, values);
    if (validateSync(body, { whitelist: true, forbidNonWhitelisted: true }).length)
      throw hiddenDraft();
    return this.uploads.create(body, userId, key, request.requestId, {
      id: path.draftId,
      updatedAt: draft.updatedAt,
      expiresAt: draft.expiresAt,
    });
  }

  @Post('sessions/:id/complete')
  @HttpCode(200)
  @ApiOperation({ summary: '服务端复核 COS 对象并确认完成' })
  @ApiEnvelopeResponse(200, UploadSessionResponseDto, '确认结果')
  complete(@Param() params: UploadSessionIdDto, @Req() request: RequestWithId) {
    return this.uploads.complete(params.id, request.authUser!.id, request.requestId);
  }

  @Post('sessions/:id/cancel')
  @HttpCode(200)
  @ApiOperation({ summary: '取消上传会话' })
  @ApiEnvelopeResponse(200, UploadSessionResponseDto, '取消结果')
  cancel(@Param() params: UploadSessionIdDto, @Req() request: RequestWithId) {
    return this.uploads.cancel(params.id, request.authUser!.id, request.requestId);
  }

  @Put('local/:id')
  @HttpCode(200)
  @ApiOperation({ summary: '私有本地存储上传入口（开发机或初期服务器）' })
  async local(
    @Param() params: UploadSessionIdDto,
    @Headers('content-type') mimeType: string | undefined,
    @Req() request: RequestWithId,
  ) {
    if (!this.storage.isLocal())
      throw new AppException(ErrorCode.RESOURCE_NOT_FOUND, '资源不存在', HttpStatus.NOT_FOUND);
    await this.uploads.receiveLocal(params.id, request.authUser!.id, mimeType ?? '', request);
    return { success: true };
  }

  @Put('local/:id/parts/:partNumber')
  @HttpCode(200)
  @ApiOperation({ summary: '仅本地模式：流式接收单个视频分片' })
  async localPart(@Param() params: VideoPartParamsDto, @Req() request: RequestWithId) {
    if (!this.storage.isLocal())
      throw new AppException(ErrorCode.RESOURCE_NOT_FOUND, '资源不存在', HttpStatus.NOT_FOUND);
    await this.uploads.receiveLocal(
      params.id,
      request.authUser!.id,
      '',
      request,
      params.partNumber,
    );
    return { success: true };
  }

  @Post('local/:id/assemble')
  @HttpCode(200)
  @ApiOperation({ summary: '仅本地模式：组装已上传的视频分片' })
  async assemble(@Param() params: UploadSessionIdDto, @Req() request: RequestWithId) {
    if (!this.storage.isLocal())
      throw new AppException(ErrorCode.RESOURCE_NOT_FOUND, '资源不存在', HttpStatus.NOT_FOUND);
    await this.uploads.assembleLocalVideo(params.id, request.authUser!.id);
    return { success: true };
  }
}
