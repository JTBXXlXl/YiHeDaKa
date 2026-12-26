import { RetiredFeatureGuard } from '../../common/http/retired-feature.guard';
import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { plainToInstance } from 'class-transformer';
import { IsUUID, validateSync } from 'class-validator';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { HttpStatus } from '@nestjs/common';
import { ContentSafetyDraftService } from '../content-safety/content-safety-draft.service';
import { PlanStatus } from '@prisma/client';
import { miniProgramApiPath } from '../../common/http/api-paths';
import type { RequestWithId } from '../../common/http/request-id.middleware';
import { ApiEnvelopeResponse } from '../../common/openapi/api-response.decorators';
import { AccessGuard } from '../auth/access.guard';
import {
  CreatePlanDto,
  GroupPlanPathDto,
  PlanBindDto,
  PlanDto,
  PlanListDto,
  PlanPageDto,
  PlanTaskListDto,
  PlanPathDto,
  PlanRequiredDto,
  PlanTaskPathDto,
  UpdatePlanDto,
} from './plan.dto';
import { PlanService } from './plan.service';

class PlanCreateDraftPathDto extends GroupPlanPathDto {
  @IsUUID() draftId!: string;
}

class PlanEditDraftPathDto extends PlanPathDto {
  @IsUUID() draftId!: string;
}

const hiddenDraft = () =>
  new AppException(ErrorCode.RESOURCE_NOT_FOUND, '修改稿不存在', HttpStatus.NOT_FOUND);

@ApiTags('plans')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@Controller(miniProgramApiPath('groups/:groupId/plans'))
export class GroupPlanController {
  constructor(
    private readonly plans: PlanService,
    private readonly drafts: ContentSafetyDraftService,
  ) {}

  private async createDraft(userId: string, groupId: string, draftId: string) {
    const draft = await this.drafts.detail(userId, draftId);
    const snapshot = draft.snapshot;
    if (
      draft.kind !== 'PLAN_EDIT' ||
      draft.targetId !== null ||
      !snapshot ||
      typeof snapshot !== 'object' ||
      Array.isArray(snapshot) ||
      (snapshot as Record<string, unknown>).groupId !== groupId
    )
      throw hiddenDraft();
    return draft;
  }

  @Post('drafts/:draftId/update')
  @HttpCode(200)
  async editCreateDraft(
    @Param() path: PlanCreateDraftPathDto,
    @Body() body: CreatePlanDto,
    @Req() req: RequestWithId,
  ) {
    const userId = req.authUser!.id;
    await this.createDraft(userId, path.groupId, path.draftId);
    await this.drafts.replacePlanCreate(userId, path.draftId, { groupId: path.groupId, ...body });
    return this.drafts.detail(userId, path.draftId);
  }

  @Post('drafts/:draftId/retry')
  @HttpCode(200)
  async retryCreateDraft(@Param() path: PlanCreateDraftPathDto, @Req() req: RequestWithId) {
    const userId = req.authUser!.id;
    const draft = await this.createDraft(userId, path.groupId, path.draftId);
    const values = { ...(draft.snapshot as Record<string, unknown>) };
    delete values.groupId;
    const body = plainToInstance(CreatePlanDto, values);
    if (validateSync(body, { whitelist: true, forbidNonWhitelisted: true }).length)
      throw hiddenDraft();
    return this.plans.create(userId, path.groupId, body, req.requestId, `draft_${path.draftId}`, {
      id: path.draftId,
      updatedAt: draft.updatedAt,
      expiresAt: draft.expiresAt,
    });
  }

  @Post()
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOperation({ summary: '在圈子内创建计划草稿' })
  @ApiEnvelopeResponse(201, PlanDto, '计划')
  create(
    @Param() path: GroupPlanPathDto,
    @Body() body: CreatePlanDto,
    @Headers('idempotency-key') key: string | undefined,
    @Req() req: RequestWithId,
  ) {
    return this.plans.create(req.authUser!.id, path.groupId, body, req.requestId, key);
  }

  @Get()
  @ApiOperation({ summary: '圈内计划稳定分页，草稿仅管理者可见' })
  @ApiEnvelopeResponse(200, PlanListDto, '计划列表')
  list(@Param() path: GroupPlanPathDto, @Query() page: PlanPageDto, @Req() req: RequestWithId) {
    return this.plans.list(req.authUser!.id, path.groupId, page);
  }
}

@ApiTags('plans')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@Controller(miniProgramApiPath('plans'))
export class PlanController {
  constructor(
    private readonly plans: PlanService,
    private readonly drafts: ContentSafetyDraftService,
  ) {}

  @Get(':id/tasks')
  @ApiOperation({ summary: '计划任务分页列表' })
  @ApiEnvelopeResponse(200, PlanTaskListDto, '计划任务列表')
  listTasks(@Param() path: PlanPathDto, @Query() page: PlanPageDto, @Req() req: RequestWithId) {
    return this.plans.listTasks(req.authUser!.id, path.id, page);
  }

  @Get(':id')
  @ApiOperation({ summary: '按圈成员与计划草稿权限查询详情' })
  @ApiEnvelopeResponse(200, PlanDto, '计划详情')
  get(@Param() path: PlanPathDto, @Req() req: RequestWithId) {
    return this.plans.get(req.authUser!.id, path.id);
  }

  @Post(':id/update')
  @HttpCode(200)
  @ApiOperation({ summary: '管理者编辑计划；发布后时区与日期变更生成新规则版本' })
  @ApiEnvelopeResponse(200, PlanDto, '计划详情')
  update(@Param() path: PlanPathDto, @Body() body: UpdatePlanDto, @Req() req: RequestWithId) {
    return this.plans.update(req.authUser!.id, path.id, body, req.requestId);
  }

  @Post(':id/drafts/:draftId/update')
  @HttpCode(200)
  async editDraft(
    @Param() path: PlanEditDraftPathDto,
    @Body() body: UpdatePlanDto,
    @Req() req: RequestWithId,
  ) {
    const userId = req.authUser!.id;
    await this.plans.assertCanEdit(userId, path.id);
    await this.drafts.replacePlanEdit(userId, path.draftId, path.id, body);
    return this.drafts.detail(userId, path.draftId);
  }

  @Post(':id/drafts/:draftId/retry')
  @HttpCode(200)
  async retryDraft(@Param() path: PlanEditDraftPathDto, @Req() req: RequestWithId) {
    const userId = req.authUser!.id;
    const draft = await this.drafts.detail(userId, path.draftId);
    if (draft.kind !== 'PLAN_EDIT' || draft.targetId !== path.id) throw hiddenDraft();
    const snapshot = draft.snapshot;
    if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) throw hiddenDraft();
    const values = snapshot as Record<string, unknown>;
    if (Object.entries(values).some(([key, value]) => key !== 'endDate' && value === null))
      throw hiddenDraft();
    const body = plainToInstance(UpdatePlanDto, snapshot);
    if (
      !Object.keys(body).length ||
      validateSync(body, { whitelist: true, forbidNonWhitelisted: true }).length
    )
      throw hiddenDraft();
    return this.plans.update(userId, path.id, body, req.requestId, {
      id: path.draftId,
      updatedAt: draft.updatedAt,
      expiresAt: draft.expiresAt,
    });
  }

  @Post(':id/publish')
  @HttpCode(200)
  @ApiEnvelopeResponse(200, PlanDto, '计划详情')
  publish(@Param() path: PlanPathDto, @Req() req: RequestWithId) {
    return this.plans.transition(req.authUser!.id, path.id, PlanStatus.PUBLISHED, req.requestId);
  }

  @Post(':id/end')
  @HttpCode(200)
  @ApiEnvelopeResponse(200, PlanDto, '计划详情')
  end(@Param() path: PlanPathDto, @Req() req: RequestWithId) {
    return this.plans.transition(req.authUser!.id, path.id, PlanStatus.ENDED, req.requestId);
  }

  @Post(':id/archive')
  @HttpCode(200)
  @ApiEnvelopeResponse(200, PlanDto, '计划详情')
  archive(@Param() path: PlanPathDto, @Req() req: RequestWithId) {
    return this.plans.transition(req.authUser!.id, path.id, PlanStatus.ARCHIVED, req.requestId);
  }

  @Post(':id/tasks/:activityId/bind')
  @HttpCode(200)
  @ApiEnvelopeResponse(200, PlanDto, '计划详情')
  bind(@Param() path: PlanTaskPathDto, @Body() body: PlanBindDto, @Req() req: RequestWithId) {
    return this.plans.bind(
      req.authUser!.id,
      path.id,
      path.activityId,
      body.requiredInPlan ?? false,
      req.requestId,
    );
  }

  @Post(':id/tasks/:activityId/required')
  @HttpCode(200)
  @ApiEnvelopeResponse(200, PlanDto, '计划详情')
  required(
    @Param() path: PlanTaskPathDto,
    @Body() body: PlanRequiredDto,
    @Req() req: RequestWithId,
  ) {
    return this.plans.bind(
      req.authUser!.id,
      path.id,
      path.activityId,
      body.requiredInPlan,
      req.requestId,
      true,
    );
  }

  @Post(':id/tasks/:activityId/unbind')
  @UseGuards(RetiredFeatureGuard)
  @HttpCode(200)
  @ApiEnvelopeResponse(200, PlanDto, '计划详情')
  unbind(@Param() path: PlanTaskPathDto, @Req() req: RequestWithId) {
    return this.plans.unbind(req.authUser!.id, path.id, path.activityId, req.requestId);
  }
}
