import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import type { Response } from 'express';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { miniProgramApiPath } from '../../common/http/api-paths';
import type { RequestWithId } from '../../common/http/request-id.middleware';
import { ApiErrorEnvelopeDto } from '../../common/openapi/api-envelope.dto';
import { ApiEnvelopeResponse } from '../../common/openapi/api-response.decorators';
import { AccessGuard } from '../auth/access.guard';
import {
  CreateSigninSessionDto,
  ClosedSigninSessionDto,
  ScanSigninDto,
  SigninActivityIdDto,
  SigninDraftPathDto,
  SigninQrAssetPathDto,
  SigninQrTokenDto,
  SigninResultDto,
  SigninSessionIdDto,
  SigninSessionResultDto,
} from './signin.dto';
import { SigninService } from './signin.service';
import { SigninQrService } from './signin-qr.service';
import { ContentSafetyDraftService } from '../content-safety/content-safety-draft.service';

@ApiTags('signin')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@ApiResponse({ status: 400, type: ApiErrorEnvelopeDto })
@ApiResponse({ status: 401, type: ApiErrorEnvelopeDto })
@ApiResponse({ status: 404, type: ApiErrorEnvelopeDto })
@ApiResponse({ status: 409, type: ApiErrorEnvelopeDto })
@Controller(miniProgramApiPath('activities'))
export class SigninSessionController {
  constructor(
    private readonly signin: SigninService,
    private readonly drafts: ContentSafetyDraftService,
  ) {}

  private async sessionDraft(userId: string, activityId: string, draftId: string) {
    const draft = await this.drafts.detail(userId, draftId);
    if (draft.kind !== 'SIGNIN_EDIT' || draft.targetId !== activityId)
      throw new AppException(ErrorCode.RESOURCE_NOT_FOUND, '修改稿不存在', HttpStatus.NOT_FOUND);
    const snapshot = draft.snapshot;
    if (
      !snapshot ||
      typeof snapshot !== 'object' ||
      Array.isArray(snapshot) ||
      Object.keys(snapshot).sort().join(',') !== 'endsAt,startsAt,title'
    )
      throw new AppException(ErrorCode.CONFLICT, '修改稿内容无效', HttpStatus.CONFLICT);
    const body = plainToInstance(CreateSigninSessionDto, snapshot);
    if (validateSync(body).length)
      throw new AppException(ErrorCode.CONFLICT, '修改稿内容无效', HttpStatus.CONFLICT);
    return { draft, body };
  }

  @Post(':id/checkin-sessions/drafts/:draftId/update')
  @HttpCode(200)
  @ApiOperation({ summary: '本人编辑签到场次审核失败稿' })
  async updateDraft(
    @Param() path: SigninDraftPathDto,
    @Body() body: CreateSigninSessionDto,
    @Req() req: RequestWithId,
  ) {
    const userId = req.authUser!.id;
    await this.sessionDraft(userId, path.id, path.draftId);
    await this.drafts.replaceSigninSession(userId, path.draftId, path.id, body);
    return this.drafts.detail(userId, path.draftId);
  }

  @Post(':id/checkin-sessions/drafts/:draftId/retry')
  @HttpCode(200)
  @ApiOperation({ summary: '本人显式重试签到场次审核失败稿' })
  async retryDraft(@Param() path: SigninDraftPathDto, @Req() req: RequestWithId) {
    const userId = req.authUser!.id;
    const { draft, body } = await this.sessionDraft(userId, path.id, path.draftId);
    return this.signin.createSession(path.id, userId, body, draft.requestKey, req.requestId, {
      id: draft.id,
      updatedAt: draft.updatedAt,
      expiresAt: draft.expiresAt,
    });
  }

  @Post(':id/checkin-sessions')
  @HttpCode(200)
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOperation({ summary: '签到活动发起人创建一键签到场次' })
  @ApiEnvelopeResponse(200, SigninSessionResultDto, '签到场次')
  create(
    @Param() params: SigninActivityIdDto,
    @Body() body: CreateSigninSessionDto,
    @Headers('idempotency-key') key: string | undefined,
    @Req() req: RequestWithId,
  ) {
    return this.signin.createSession(params.id, req.authUser!.id, body, key ?? '', req.requestId);
  }
}

@ApiTags('signin')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@ApiResponse({ status: 400, type: ApiErrorEnvelopeDto })
@ApiResponse({ status: 401, type: ApiErrorEnvelopeDto })
@ApiResponse({ status: 404, type: ApiErrorEnvelopeDto })
@ApiResponse({ status: 409, type: ApiErrorEnvelopeDto })
@ApiResponse({ status: 429, type: ApiErrorEnvelopeDto })
@ApiResponse({ status: 503, type: ApiErrorEnvelopeDto })
@Controller(miniProgramApiPath('checkin-sessions'))
export class SigninController {
  constructor(
    private readonly signin: SigninService,
    private readonly qr: SigninQrService,
  ) {}

  @Post(':id/qr-token')
  @HttpCode(200)
  @ApiOperation({ summary: '发起人获取 45 秒轮换的动态签到令牌与小程序码素材' })
  @ApiEnvelopeResponse(200, SigninQrTokenDto, '扫码令牌')
  issue(@Param() params: SigninSessionIdDto, @Req() req: RequestWithId) {
    return this.qr.issue(params.id, req.authUser!.id);
  }

  @Get('qr-assets/:assetId')
  @ApiOperation({ summary: '鉴权下载短期签到小程序码（PNG/JPEG）；不可缓存' })
  @ApiResponse({
    status: 200,
    content: {
      'image/png': { schema: { type: 'string', format: 'binary' } },
      'image/jpeg': { schema: { type: 'string', format: 'binary' } },
    },
  })
  async asset(
    @Param() params: SigninQrAssetPathDto,
    @Req() req: RequestWithId,
    @Res() res: Response,
  ) {
    const image = await this.qr.asset(req.authUser!.id, params.assetId);
    const jpeg = image.length >= 3 && image[0] === 0xff && image[1] === 0xd8 && image[2] === 0xff;
    res.setHeader('Content-Type', jpeg ? 'image/jpeg' : 'image/png');
    res.setHeader('Cache-Control', 'no-store');
    res.status(HttpStatus.OK).send(image);
  }

  @Post('scan')
  @HttpCode(200)
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiHeader({ name: 'X-Device-Id', required: false, description: '设备标识，仅用于附加限流' })
  @ApiOperation({ summary: '用短期签到码或小程序码 scene 扫码；重复和已消费码被拒绝' })
  @ApiEnvelopeResponse(200, SigninResultDto, '扫码签到结果')
  async scan(
    @Body() body: ScanSigninDto,
    @Headers('idempotency-key') key: string | undefined,
    @Headers('x-device-id') deviceId: string | undefined,
    @Req() req: RequestWithId,
  ) {
    if (Boolean(body.token) === Boolean(body.scene))
      throw new AppException(
        ErrorCode.VALIDATION_FAILED,
        '请提供 token 或 scene 之一',
        HttpStatus.BAD_REQUEST,
      );
    const token = body.token ?? (await this.qr.resolveScene(body.scene!));
    return this.qr.scan(
      token,
      req.authUser!.id,
      key ?? '',
      req.requestId,
      req.ip || 'unknown',
      deviceId,
    );
  }

  @Post(':id/close')
  @HttpCode(200)
  @ApiOperation({ summary: '发起人提前关闭签到场次' })
  @ApiEnvelopeResponse(200, ClosedSigninSessionDto, '关闭结果')
  close(@Param() params: SigninSessionIdDto, @Req() req: RequestWithId) {
    return this.qr.close(params.id, req.authUser!.id, req.requestId);
  }

  @Post(':id/signin')
  @HttpCode(200)
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOperation({ summary: '当前成员一键签到；每人每场只产生一条记录' })
  @ApiEnvelopeResponse(200, SigninResultDto, '签到结果')
  sign(
    @Param() params: SigninSessionIdDto,
    @Headers('idempotency-key') key: string | undefined,
    @Req() req: RequestWithId,
  ) {
    return this.signin.sign(params.id, req.authUser!.id, key ?? '', req.requestId);
  }
}
