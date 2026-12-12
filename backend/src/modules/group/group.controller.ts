import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { plainToInstance } from 'class-transformer';
import { IsUUID, validateSync } from 'class-validator';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { HttpStatus } from '@nestjs/common';
import { miniProgramApiPath } from '../../common/http/api-paths';
import type { RequestWithId } from '../../common/http/request-id.middleware';
import { ApiEnvelopeResponse } from '../../common/openapi/api-response.decorators';
import { ApiErrorEnvelopeDto } from '../../common/openapi/api-envelope.dto';
import { AccessGuard } from '../auth/access.guard';
import { ContentSafetyDraftService } from '../content-safety/content-safety-draft.service';
import {
  ApplicationIdDto,
  CreateGroupDto,
  GroupApplicationDto,
  GroupApplicationsPageDto,
  GroupDto,
  GroupIdDto,
  GroupListPageDto,
  GroupMembersPageDto,
  GroupMemberSearchQueryDto,
  GroupPageDto,
  UpdateGroupDto,
} from './group.dto';
import { GroupLeaderboardPageDto, GroupLeaderboardQueryDto } from './group-leaderboard.dto';
import { GroupLeaderboardService } from './group-leaderboard.service';
import { GroupService } from './group.service';

class GroupDraftPathDto extends GroupIdDto {
  @IsUUID() draftId!: string;
}

class GroupCreateDraftPathDto {
  @IsUUID() draftId!: string;
}

const hiddenGroupDraft = () =>
  new AppException(ErrorCode.RESOURCE_NOT_FOUND, '修改稿不存在', HttpStatus.NOT_FOUND);

@ApiTags('groups')
@ApiBearerAuth()
@ApiResponse({
  status: 401,
  type: ApiErrorEnvelopeDto,
  description: 'UNAUTHORIZED / SESSION_INVALID',
})
@ApiResponse({ status: 400, type: ApiErrorEnvelopeDto, description: 'VALIDATION_FAILED' })
@ApiResponse({ status: 403, type: ApiErrorEnvelopeDto, description: 'FORBIDDEN' })
@ApiResponse({ status: 404, type: ApiErrorEnvelopeDto, description: 'RESOURCE_NOT_FOUND' })
@ApiResponse({ status: 409, type: ApiErrorEnvelopeDto, description: 'CONFLICT' })
@UseGuards(AccessGuard)
@Controller(miniProgramApiPath('groups'))
export class GroupController {
  constructor(
    private readonly groups: GroupService,
    private readonly leaderboards: GroupLeaderboardService,
    private readonly drafts: ContentSafetyDraftService,
  ) {}

  @Post()
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: '8–80 位字母、数字、点、下划线或连字符；重试复用同一键',
  })
  @ApiOperation({ summary: '创建群组；创建者成为唯一 OWNER' })
  @ApiEnvelopeResponse(201, GroupDto, '创建成功')
  create(
    @Body() body: CreateGroupDto,
    @Headers('idempotency-key') key: string | undefined,
    @Req() req: RequestWithId,
  ) {
    return this.groups.create(req.authUser!.id, body, req.requestId, key);
  }

  @Post('drafts/:draftId/update')
  @HttpCode(200)
  async editCreateDraft(
    @Param() path: GroupCreateDraftPathDto,
    @Body() body: CreateGroupDto,
    @Req() req: RequestWithId,
  ) {
    const userId = req.authUser!.id;
    await this.drafts.replaceGroupCreate(userId, path.draftId, body);
    return this.drafts.detail(userId, path.draftId);
  }

  @Post('drafts/:draftId/retry')
  @HttpCode(200)
  async retryCreateDraft(@Param() path: GroupCreateDraftPathDto, @Req() req: RequestWithId) {
    const userId = req.authUser!.id;
    const draft = await this.drafts.detail(userId, path.draftId);
    if (draft.kind !== 'GROUP_EDIT' || draft.targetId !== null) throw hiddenGroupDraft();
    const snapshot = draft.snapshot;
    if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot))
      throw hiddenGroupDraft();
    const body = plainToInstance(CreateGroupDto, snapshot);
    if (validateSync(body, { whitelist: true, forbidNonWhitelisted: true }).length)
      throw hiddenGroupDraft();
    return this.groups.create(userId, body, req.requestId, `draft_${path.draftId}`, {
      id: path.draftId,
      updatedAt: draft.updatedAt,
      expiresAt: draft.expiresAt,
    });
  }

  @Get('mine')
  @ApiOperation({ summary: '我的圈子及待审申请' })
  @ApiEnvelopeResponse(200, GroupListPageDto, '我的圈子')
  mine(@Query() page: GroupPageDto, @Req() req: RequestWithId) {
    return this.groups.mine(req.authUser!.id, page);
  }

  @Get(':id')
  @ApiOperation({ summary: '查看群组；非成员仅可查看可发现群的公开摘要' })
  @ApiEnvelopeResponse(200, GroupDto, '群组详情')
  get(@Param() params: GroupIdDto, @Req() req: RequestWithId) {
    return this.groups.get(req.authUser!.id, params.id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'OWNER/ADMIN 修改群组基础设置' })
  @ApiEnvelopeResponse(200, GroupDto, '修改成功')
  update(@Param() params: GroupIdDto, @Body() body: UpdateGroupDto, @Req() req: RequestWithId) {
    return this.groups.update(req.authUser!.id, params.id, body, req.requestId);
  }

  @Post(':id/drafts/:draftId/update')
  @HttpCode(200)
  async editDraft(
    @Param() path: GroupDraftPathDto,
    @Body() body: UpdateGroupDto,
    @Req() req: RequestWithId,
  ) {
    const userId = req.authUser!.id;
    await this.groups.assertCanEdit(userId, path.id);
    await this.drafts.replaceGroup(userId, path.draftId, path.id, body);
    return this.drafts.detail(userId, path.draftId);
  }

  @Post(':id/drafts/:draftId/retry')
  @HttpCode(200)
  async retryDraft(@Param() path: GroupDraftPathDto, @Req() req: RequestWithId) {
    const userId = req.authUser!.id;
    const draft = await this.drafts.detail(userId, path.draftId);
    if (draft.kind !== 'GROUP_EDIT' || draft.targetId !== path.id) throw hiddenGroupDraft();
    const snapshot = draft.snapshot;
    if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot))
      throw hiddenGroupDraft();
    const values = snapshot as Record<string, unknown>;
    if (Object.entries(values).some(([key, value]) => key !== 'coverFileId' && value === null))
      throw hiddenGroupDraft();
    const body = plainToInstance(UpdateGroupDto, snapshot);
    if (
      !Object.keys(body).length ||
      validateSync(body, { whitelist: true, forbidNonWhitelisted: true }).length
    )
      throw hiddenGroupDraft();
    return this.groups.update(userId, path.id, body, req.requestId, {
      id: path.draftId,
      updatedAt: draft.updatedAt,
      expiresAt: draft.expiresAt,
    });
  }

  @Get(':id/leaderboards')
  @ApiOperation({
    summary: 'M10-BE-03 圈子五维排行；完成日切片保持兼容',
  })
  @ApiEnvelopeResponse(200, GroupLeaderboardPageDto, '排行榜分页')
  leaderboard(
    @Param() params: GroupIdDto,
    @Query() query: GroupLeaderboardQueryDto,
    @Req() req: RequestWithId,
  ) {
    return this.leaderboards.list(req.authUser!.id, params.id, query);
  }

  @Get(':id/members')
  @ApiOperation({ summary: '按权限查询有效成员' })
  @ApiEnvelopeResponse(200, GroupMembersPageDto, '成员列表')
  members(
    @Param() params: GroupIdDto,
    @Query() page: GroupMemberSearchQueryDto,
    @Req() req: RequestWithId,
  ) {
    return this.groups.members(req.authUser!.id, params.id, page);
  }

  @Post(':id/applications')
  @HttpCode(200)
  @ApiOperation({
    summary: '申请加入可发现群；重复请求返回当前结果。私有群邀请加入由 M2-BE-04 提供',
  })
  @ApiEnvelopeResponse(200, GroupApplicationDto, '申请或加入结果')
  apply(@Param() params: GroupIdDto, @Req() req: RequestWithId) {
    return this.groups.apply(req.authUser!.id, params.id, req.requestId);
  }

  @Get(':id/applications')
  @ApiOperation({ summary: 'OWNER/ADMIN 查询待处理申请' })
  @ApiEnvelopeResponse(200, GroupApplicationsPageDto, '待处理申请')
  applications(
    @Param() params: GroupIdDto,
    @Query() page: GroupPageDto,
    @Req() req: RequestWithId,
  ) {
    return this.groups.applications(req.authUser!.id, params.id, page);
  }

  @Post(':id/applications/:applicationId/approve')
  @HttpCode(200)
  @ApiOperation({ summary: 'OWNER/ADMIN 批准待处理申请' })
  @ApiEnvelopeResponse(200, GroupApplicationDto, '批准结果')
  approve(@Param() params: ApplicationIdDto, @Req() req: RequestWithId) {
    return this.groups.review(
      req.authUser!.id,
      params.id,
      params.applicationId,
      true,
      req.requestId,
    );
  }

  @Post(':id/applications/:applicationId/reject')
  @HttpCode(200)
  @ApiOperation({ summary: 'OWNER/ADMIN 驳回待处理申请' })
  @ApiEnvelopeResponse(200, GroupApplicationDto, '驳回结果')
  reject(@Param() params: ApplicationIdDto, @Req() req: RequestWithId) {
    return this.groups.review(
      req.authUser!.id,
      params.id,
      params.applicationId,
      false,
      req.requestId,
    );
  }

  @Post(':id/applications/:applicationId/withdraw')
  @HttpCode(200)
  @ApiOperation({ summary: '申请人撤销待处理申请' })
  @ApiEnvelopeResponse(200, GroupApplicationDto, '撤销结果')
  withdraw(@Param() params: ApplicationIdDto, @Req() req: RequestWithId) {
    return this.groups.withdraw(req.authUser!.id, params.id, params.applicationId, req.requestId);
  }
}
