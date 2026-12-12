import { Body, Controller, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { miniProgramApiPath } from '../../common/http/api-paths';
import type { RequestWithId } from '../../common/http/request-id.middleware';
import { ApiEnvelopeResponse } from '../../common/openapi/api-response.decorators';
import { ApiErrorEnvelopeDto } from '../../common/openapi/api-envelope.dto';
import { AccessGuard } from '../auth/access.guard';
import {
  CreateInviteDto,
  InviteClaimPathDto,
  InviteCodeDto,
  InviteDto,
  InviteIdDto,
  InviteSceneDto,
} from './invite.dto';
import { InviteService } from './invite.service';

@ApiTags('invites')
@ApiBearerAuth()
@ApiResponse({ status: 400, type: ApiErrorEnvelopeDto })
@ApiResponse({ status: 401, type: ApiErrorEnvelopeDto })
@ApiResponse({ status: 403, type: ApiErrorEnvelopeDto })
@ApiResponse({ status: 404, type: ApiErrorEnvelopeDto })
@ApiResponse({ status: 409, type: ApiErrorEnvelopeDto })
@UseGuards(AccessGuard)
@Controller(miniProgramApiPath('invites'))
export class InviteController {
  constructor(private readonly invites: InviteService) {}

  @Post()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: '创建群组或活动邀请；明文 code 仅在本次响应返回' })
  @ApiEnvelopeResponse(201, InviteDto, '创建邀请')
  create(@Body() body: CreateInviteDto, @Req() req: RequestWithId) {
    return this.invites.create(req.authUser!.id, body, req.requestId);
  }

  @Post('resolve')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({ summary: '在请求体中解析邀请码，避免 URL 日志泄露' })
  @ApiEnvelopeResponse(200, InviteDto, '邀请摘要')
  resolve(@Body() body: InviteCodeDto, @Req() req: RequestWithId) {
    return this.invites.resolve(req.authUser!.id, body.code);
  }

  @Post('join')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: '通过邀请直接加入或提交审核申请' })
  @ApiEnvelopeResponse(200, InviteDto, '加入结果')
  join(@Body() body: InviteCodeDto, @Req() req: RequestWithId) {
    return this.invites.join(req.authUser!.id, body.code, req.requestId, body.channelId);
  }

  @Post('resolve-scene')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({ summary: '扫码后解析小程序码场景别名' })
  @ApiEnvelopeResponse(200, InviteDto, '邀请摘要')
  resolveScene(@Body() body: InviteSceneDto, @Req() req: RequestWithId) {
    return this.invites.resolveScene(req.authUser!.id, body.scene);
  }

  @Post('join-scene')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: '通过小程序码场景别名加入同一邀请' })
  @ApiEnvelopeResponse(200, InviteDto, '加入结果')
  joinScene(@Body() body: InviteSceneDto, @Req() req: RequestWithId) {
    return this.invites.joinScene(req.authUser!.id, body.scene, req.requestId);
  }

  @Post(':id/revoke')
  @HttpCode(200)
  @ApiOperation({ summary: '发起人撤销邀请' })
  @ApiEnvelopeResponse(200, InviteDto, '撤销结果')
  revoke(@Param() path: InviteIdDto, @Req() req: RequestWithId) {
    return this.invites.revoke(req.authUser!.id, path.id, req.requestId);
  }

  @Post(':id/claims/:claimId/approve')
  @HttpCode(200)
  @ApiOperation({ summary: '活动发起人批准邀请加入申请；群组使用既有群组审核接口' })
  @ApiEnvelopeResponse(200, InviteDto, '批准结果')
  approve(@Param() path: InviteClaimPathDto, @Req() req: RequestWithId) {
    return this.invites.reviewActivity(
      req.authUser!.id,
      path.id,
      path.claimId,
      true,
      req.requestId,
    );
  }

  @Post(':id/claims/:claimId/reject')
  @HttpCode(200)
  @ApiOperation({ summary: '活动发起人拒绝邀请加入申请' })
  @ApiEnvelopeResponse(200, InviteDto, '拒绝结果')
  reject(@Param() path: InviteClaimPathDto, @Req() req: RequestWithId) {
    return this.invites.reviewActivity(
      req.authUser!.id,
      path.id,
      path.claimId,
      false,
      req.requestId,
    );
  }
}
