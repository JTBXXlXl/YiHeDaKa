import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { miniProgramApiPath } from '../../common/http/api-paths';
import type { RequestWithId } from '../../common/http/request-id.middleware';
import { ApiEnvelopeResponse } from '../../common/openapi/api-response.decorators';
import { ApiErrorEnvelopeDto } from '../../common/openapi/api-envelope.dto';
import { AccessGuard } from '../auth/access.guard';
import { GroupIdDto, GroupPageDto } from './group.dto';
import {
  ConfirmGroupActionDto,
  DisableGroupMemberDto,
  GroupDisableDraftPathDto,
  GroupManagementLogsPageDto,
  GroupManagementResultDto,
  GroupMemberPathDto,
  GroupReasonDto,
  TransferGroupOwnerDto,
} from './group-management.dto';
import { GroupManagementService } from './group-management.service';
import { ContentSafetyDraftService } from '../content-safety/content-safety-draft.service';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { HttpStatus } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';

@ApiTags('group-management')
@ApiBearerAuth()
@ApiResponse({ status: 400, type: ApiErrorEnvelopeDto, description: 'VALIDATION_FAILED' })
@ApiResponse({ status: 401, type: ApiErrorEnvelopeDto, description: 'SESSION_INVALID' })
@ApiResponse({ status: 403, type: ApiErrorEnvelopeDto, description: 'FORBIDDEN' })
@ApiResponse({ status: 404, type: ApiErrorEnvelopeDto, description: 'RESOURCE_NOT_FOUND' })
@ApiResponse({ status: 409, type: ApiErrorEnvelopeDto, description: 'CONFLICT' })
@UseGuards(AccessGuard)
@Controller(miniProgramApiPath('groups'))
export class GroupManagementController {
  constructor(
    private readonly management: GroupManagementService,
    private readonly drafts: ContentSafetyDraftService,
  ) {}

  private async disableDraft(
    userId: string,
    groupId: string,
    targetUserId: string,
    draftId: string,
  ) {
    const draft = await this.drafts.detail(userId, draftId);
    if (draft.kind !== 'GROUP_MANAGEMENT' || draft.targetId !== groupId)
      throw new AppException(ErrorCode.RESOURCE_NOT_FOUND, '修改稿不存在', HttpStatus.NOT_FOUND);
    const snapshot = draft.snapshot as Record<string, unknown>;
    if (
      !snapshot ||
      typeof snapshot !== 'object' ||
      snapshot.action !== 'DISABLE' ||
      snapshot.groupId !== groupId ||
      snapshot.targetUserId !== targetUserId
    )
      throw new AppException(ErrorCode.CONFLICT, '修改稿内容无效', HttpStatus.CONFLICT);
    const body = plainToInstance(DisableGroupMemberDto, {
      reason: snapshot.reason,
      until: snapshot.until ?? undefined,
    });
    if (validateSync(body).length)
      throw new AppException(ErrorCode.CONFLICT, '修改稿内容无效', HttpStatus.CONFLICT);
    return { draft, body };
  }

  private async managementActionDraft(
    actorId: string,
    groupId: string,
    targetUserId: string,
    draftId: string,
    action: 'REMOVE' | 'ENABLE',
  ) {
    const draft = await this.drafts.detail(actorId, draftId);
    if (draft.kind !== 'GROUP_MANAGEMENT' || draft.targetId !== groupId)
      throw new AppException(ErrorCode.RESOURCE_NOT_FOUND, '修改稿不存在', HttpStatus.NOT_FOUND);
    const snapshot = draft.snapshot as Record<string, unknown>;
    if (
      !snapshot ||
      typeof snapshot !== 'object' ||
      snapshot.action !== action ||
      snapshot.groupId !== groupId ||
      snapshot.targetUserId !== targetUserId
    )
      throw new AppException(ErrorCode.CONFLICT, '修改稿内容无效', HttpStatus.CONFLICT);
    const body = plainToInstance(GroupReasonDto, { reason: snapshot.reason ?? undefined });
    if (validateSync(body).length)
      throw new AppException(ErrorCode.CONFLICT, '修改稿内容无效', HttpStatus.CONFLICT);
    return { draft, body };
  }

  private async updateManagementActionDraft(
    path: GroupDisableDraftPathDto,
    body: GroupReasonDto,
    req: RequestWithId,
    action: 'REMOVE' | 'ENABLE',
  ) {
    const actorId = req.authUser!.id;
    await this.management.assertCanManageMemberAction(actorId, path.id, path.userId, action);
    await this.managementActionDraft(actorId, path.id, path.userId, path.draftId, action);
    await this.drafts.replaceGroupManagement(actorId, path.draftId, path.id, {
      action,
      groupId: path.id,
      targetUserId: path.userId,
      reason: body.reason?.trim() || null,
    });
    return this.drafts.detail(actorId, path.draftId);
  }

  @Post(':id/members/:userId/remove/drafts/:draftId/update')
  @HttpCode(200)
  @ApiOperation({ summary: '本人编辑审核失败的移除成员原因' })
  updateRemoveDraft(
    @Param() path: GroupDisableDraftPathDto,
    @Body() body: GroupReasonDto,
    @Req() req: RequestWithId,
  ) {
    return this.updateManagementActionDraft(path, body, req, 'REMOVE');
  }

  @Post(':id/members/:userId/remove/drafts/:draftId/retry')
  @HttpCode(200)
  @ApiOperation({ summary: '本人显式重试审核失败的移除成员操作' })
  async retryRemoveDraft(@Param() path: GroupDisableDraftPathDto, @Req() req: RequestWithId) {
    const actorId = req.authUser!.id;
    const { draft, body } = await this.managementActionDraft(
      actorId,
      path.id,
      path.userId,
      path.draftId,
      'REMOVE',
    );
    return this.management.remove(actorId, path.id, path.userId, req.requestId, body.reason, {
      id: draft.id,
      updatedAt: draft.updatedAt,
      expiresAt: draft.expiresAt,
    });
  }

  @Post(':id/members/:userId/enable/drafts/:draftId/update')
  @HttpCode(200)
  @ApiOperation({ summary: '本人编辑审核失败的恢复成员原因' })
  updateEnableDraft(
    @Param() path: GroupDisableDraftPathDto,
    @Body() body: GroupReasonDto,
    @Req() req: RequestWithId,
  ) {
    return this.updateManagementActionDraft(path, body, req, 'ENABLE');
  }

  @Post(':id/members/:userId/enable/drafts/:draftId/retry')
  @HttpCode(200)
  @ApiOperation({ summary: '本人显式重试审核失败的恢复成员操作' })
  async retryEnableDraft(@Param() path: GroupDisableDraftPathDto, @Req() req: RequestWithId) {
    const actorId = req.authUser!.id;
    const { draft, body } = await this.managementActionDraft(
      actorId,
      path.id,
      path.userId,
      path.draftId,
      'ENABLE',
    );
    return this.management.enable(actorId, path.id, path.userId, req.requestId, body.reason, {
      id: draft.id,
      updatedAt: draft.updatedAt,
      expiresAt: draft.expiresAt,
    });
  }

  @Post(':id/members/:userId/disable/drafts/:draftId/update')
  @HttpCode(200)
  @ApiOperation({ summary: '本人编辑审核失败的禁用成员原因' })
  async updateDisableDraft(
    @Param() path: GroupDisableDraftPathDto,
    @Body() body: DisableGroupMemberDto,
    @Req() req: RequestWithId,
  ) {
    const actorId = req.authUser!.id;
    await this.management.assertCanDisable(actorId, path.id, path.userId);
    await this.disableDraft(actorId, path.id, path.userId, path.draftId);
    await this.drafts.replaceGroupManagement(actorId, path.draftId, path.id, {
      action: 'DISABLE',
      groupId: path.id,
      targetUserId: path.userId,
      reason: body.reason.trim(),
      until: body.until ?? null,
    });
    return this.drafts.detail(actorId, path.draftId);
  }

  @Post(':id/members/:userId/disable/drafts/:draftId/retry')
  @HttpCode(200)
  @ApiOperation({ summary: '本人显式重试审核失败的禁用成员操作' })
  async retryDisableDraft(@Param() path: GroupDisableDraftPathDto, @Req() req: RequestWithId) {
    const actorId = req.authUser!.id;
    const { draft, body } = await this.disableDraft(actorId, path.id, path.userId, path.draftId);
    return this.management.disable(
      actorId,
      path.id,
      path.userId,
      req.requestId,
      body.reason,
      body.until,
      { id: draft.id, updatedAt: draft.updatedAt, expiresAt: draft.expiresAt },
    );
  }

  @Delete(':id/members/:userId')
  @HttpCode(200)
  @ApiOperation({ summary: 'OWNER/ADMIN 移除普通成员' })
  @ApiEnvelopeResponse(200, GroupManagementResultDto, '移除结果')
  remove(
    @Param() path: GroupMemberPathDto,
    @Body() body: GroupReasonDto,
    @Req() req: RequestWithId,
  ) {
    return this.management.remove(
      req.authUser!.id,
      path.id,
      path.userId,
      req.requestId,
      body?.reason,
    );
  }

  @Put(':id/admins/:userId')
  @HttpCode(200)
  @ApiOperation({ summary: 'OWNER 设置管理员' })
  @ApiEnvelopeResponse(200, GroupManagementResultDto, '设置结果')
  grant(@Param() path: GroupMemberPathDto, @Req() req: RequestWithId) {
    return this.management.setAdmin(req.authUser!.id, path.id, path.userId, true, req.requestId);
  }

  @Delete(':id/admins/:userId')
  @HttpCode(200)
  @ApiOperation({ summary: 'OWNER 取消管理员' })
  @ApiEnvelopeResponse(200, GroupManagementResultDto, '取消结果')
  revoke(@Param() path: GroupMemberPathDto, @Req() req: RequestWithId) {
    return this.management.setAdmin(req.authUser!.id, path.id, path.userId, false, req.requestId);
  }

  @Post(':id/members/:userId/disable')
  @HttpCode(200)
  @ApiOperation({ summary: 'OWNER/ADMIN 禁止普通成员参与' })
  @ApiEnvelopeResponse(200, GroupManagementResultDto, '禁用结果')
  disable(
    @Param() path: GroupMemberPathDto,
    @Body() body: DisableGroupMemberDto,
    @Req() req: RequestWithId,
  ) {
    return this.management.disable(
      req.authUser!.id,
      path.id,
      path.userId,
      req.requestId,
      body.reason,
      body.until,
    );
  }

  @Post(':id/members/:userId/enable')
  @HttpCode(200)
  @ApiOperation({ summary: 'OWNER/ADMIN 恢复普通成员参与' })
  @ApiEnvelopeResponse(200, GroupManagementResultDto, '恢复结果')
  enable(
    @Param() path: GroupMemberPathDto,
    @Body() body: GroupReasonDto,
    @Req() req: RequestWithId,
  ) {
    return this.management.enable(
      req.authUser!.id,
      path.id,
      path.userId,
      req.requestId,
      body?.reason,
    );
  }

  @Post(':id/leave')
  @HttpCode(200)
  @ApiOperation({ summary: 'ADMIN/MEMBER 退出群组；OWNER 须先转让' })
  @ApiEnvelopeResponse(200, GroupManagementResultDto, '退出结果')
  leave(@Param() path: GroupIdDto, @Req() req: RequestWithId) {
    return this.management.leave(req.authUser!.id, path.id, req.requestId);
  }

  @Post(':id/transfer-owner')
  @HttpCode(200)
  @ApiOperation({ summary: 'OWNER 二次确认后原子转让群主' })
  @ApiEnvelopeResponse(200, GroupManagementResultDto, '转让结果')
  transfer(
    @Param() path: GroupIdDto,
    @Body() body: TransferGroupOwnerDto,
    @Req() req: RequestWithId,
  ) {
    return this.management.transfer(
      req.authUser!.id,
      path.id,
      body.targetUserId,
      body.confirm,
      req.requestId,
    );
  }

  @Post(':id/dissolve')
  @HttpCode(200)
  @ApiOperation({ summary: 'OWNER 二次确认后解散群组，保留历史' })
  @ApiEnvelopeResponse(200, GroupManagementResultDto, '解散结果')
  dissolve(
    @Param() path: GroupIdDto,
    @Body() body: ConfirmGroupActionDto,
    @Req() req: RequestWithId,
  ) {
    return this.management.dissolve(req.authUser!.id, path.id, body.confirm, req.requestId);
  }

  @Get(':id/management-logs')
  @ApiOperation({ summary: 'OWNER/ADMIN 查询管理操作审计' })
  @ApiEnvelopeResponse(200, GroupManagementLogsPageDto, '审计列表')
  logs(@Param() path: GroupIdDto, @Query() page: GroupPageDto, @Req() req: RequestWithId) {
    return this.management.logs(req.authUser!.id, path.id, page);
  }
}
