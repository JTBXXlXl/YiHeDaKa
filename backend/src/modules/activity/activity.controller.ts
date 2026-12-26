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
  HttpStatus,
} from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { IsUUID, validateSync } from 'class-validator';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { ContentSafetyDraftService } from '../content-safety/content-safety-draft.service';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { miniProgramApiPath } from '../../common/http/api-paths';
import type { RequestWithId } from '../../common/http/request-id.middleware';
import { ApiEnvelopeResponse } from '../../common/openapi/api-response.decorators';
import { ApiErrorEnvelopeDto } from '../../common/openapi/api-envelope.dto';
import { AccessGuard } from '../auth/access.guard';
import {
  ActivityDto,
  ActivityIdDto,
  ActivityListPageDto,
  ActivityListQueryDto,
  CreateActivityDto,
  UpdateActivityDto,
  ReopenActivityDto,
} from './activity.dto';
import { ActivityService } from './activity.service';

class ActivityEditDraftPathDto extends ActivityIdDto {
  @IsUUID() draftId!: string;
}

class ActivityCreateDraftPathDto {
  @IsUUID() draftId!: string;
}

const hiddenDraft = () =>
  new AppException(ErrorCode.RESOURCE_NOT_FOUND, '修改稿不存在', HttpStatus.NOT_FOUND);

@ApiTags('activities')
@ApiBearerAuth()
@ApiResponse({ status: 400, type: ApiErrorEnvelopeDto, description: 'VALIDATION_FAILED' })
@ApiResponse({ status: 401, type: ApiErrorEnvelopeDto, description: 'SESSION_INVALID' })
@ApiResponse({ status: 403, type: ApiErrorEnvelopeDto, description: 'FORBIDDEN' })
@ApiResponse({ status: 404, type: ApiErrorEnvelopeDto, description: 'RESOURCE_NOT_FOUND' })
@ApiResponse({ status: 409, type: ApiErrorEnvelopeDto, description: 'CONFLICT' })
@UseGuards(AccessGuard)
@Controller(miniProgramApiPath('activities'))
export class ActivityController {
  constructor(
    private readonly activities: ActivityService,
    private readonly drafts: ContentSafetyDraftService,
  ) {}

  private async createDraft(userId: string, draftId: string) {
    const draft = await this.drafts.detail(userId, draftId);
    if (draft.kind !== 'ACTIVITY_EDIT' || draft.targetId !== null) throw hiddenDraft();
    const snapshot = draft.snapshot;
    if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) throw hiddenDraft();
    const key = (snapshot as Record<string, unknown>).creationKey;
    if (
      typeof key !== 'string' ||
      !/^[A-Za-z0-9._-]{8,80}$/.test(key) ||
      key === 'personal-reading-v1'
    )
      throw hiddenDraft();
    return { draft, key };
  }

  @Post()
  @ApiHeader({ name: 'Idempotency-Key', required: true, description: '8–80 位；创建重试复用原键' })
  @ApiOperation({ summary: '创建个人或群组活动草稿' })
  @ApiEnvelopeResponse(201, ActivityDto, '创建结果')
  create(
    @Body() body: CreateActivityDto,
    @Headers('idempotency-key') key: string | undefined,
    @Req() req: RequestWithId,
  ) {
    return this.activities.create(req.authUser!.id, body, req.requestId, key);
  }

  @Post('drafts/:draftId/update')
  @HttpCode(200)
  async editCreateDraft(
    @Param() path: ActivityCreateDraftPathDto,
    @Body() body: CreateActivityDto,
    @Req() req: RequestWithId,
  ) {
    const userId = req.authUser!.id;
    const { key } = await this.createDraft(userId, path.draftId);
    await this.activities.assertCanCreate(userId, body);
    await this.drafts.replaceActivityCreate(userId, path.draftId, { ...body, creationKey: key });
    return this.drafts.detail(userId, path.draftId);
  }

  @Post('drafts/:draftId/retry')
  @HttpCode(200)
  async retryCreateDraft(@Param() path: ActivityCreateDraftPathDto, @Req() req: RequestWithId) {
    const userId = req.authUser!.id;
    const { draft, key } = await this.createDraft(userId, path.draftId);
    const values = { ...(draft.snapshot as Record<string, unknown>) };
    delete values.creationKey;
    if (Object.entries(values).some(([field, value]) => value === null && field !== 'coverFileId'))
      throw hiddenDraft();
    const body = plainToInstance(CreateActivityDto, values);
    if (validateSync(body, { whitelist: true, forbidNonWhitelisted: true }).length)
      throw hiddenDraft();
    return this.activities.create(userId, body, req.requestId, key, {
      id: path.draftId,
      updatedAt: draft.updatedAt,
      expiresAt: draft.expiresAt,
    });
  }

  @Get()
  @ApiOperation({ summary: '查询当前用户可见活动' })
  @ApiEnvelopeResponse(200, ActivityListPageDto, '活动列表')
  list(@Query() query: ActivityListQueryDto, @Req() req: RequestWithId) {
    return this.activities.list(req.authUser!.id, query);
  }

  @Get(':id')
  @ApiOperation({ summary: '按成员及群组对象权限查询活动详情或公开摘要' })
  @ApiEnvelopeResponse(200, ActivityDto, '活动详情')
  get(@Param() path: ActivityIdDto, @Req() req: RequestWithId) {
    return this.activities.get(req.authUser!.id, path.id);
  }

  @Post(':id/update')
  @HttpCode(200)
  @ApiOperation({ summary: '创建者编辑草稿；发布后可改展示资料与目标天数，目标变更生成规则版本' })
  @ApiEnvelopeResponse(200, ActivityDto, '编辑结果')
  update(@Param() path: ActivityIdDto, @Body() body: UpdateActivityDto, @Req() req: RequestWithId) {
    return this.activities.update(req.authUser!.id, path.id, body, req.requestId);
  }

  @Post(':id/drafts/:draftId/update')
  @HttpCode(200)
  async editDraft(
    @Param() path: ActivityEditDraftPathDto,
    @Body() body: UpdateActivityDto,
    @Req() req: RequestWithId,
  ) {
    const userId = req.authUser!.id;
    await this.activities.assertCanEdit(userId, path.id);
    await this.drafts.replaceActivityEdit(userId, path.draftId, path.id, body);
    return this.drafts.detail(userId, path.draftId);
  }

  @Post(':id/drafts/:draftId/retry')
  @HttpCode(200)
  async retryDraft(@Param() path: ActivityEditDraftPathDto, @Req() req: RequestWithId) {
    const userId = req.authUser!.id;
    const draft = await this.drafts.detail(userId, path.draftId);
    if (draft.kind !== 'ACTIVITY_EDIT' || draft.targetId !== path.id) throw hiddenDraft();
    const snapshot = draft.snapshot;
    if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) throw hiddenDraft();
    const values = snapshot as Record<string, unknown>;
    if (Object.entries(values).some(([key, value]) => value === null && key !== 'coverFileId'))
      throw hiddenDraft();
    const body = plainToInstance(UpdateActivityDto, snapshot);
    if (
      !Object.keys(body).length ||
      validateSync(body, { whitelist: true, forbidNonWhitelisted: true }).length
    )
      throw hiddenDraft();
    return this.activities.update(userId, path.id, body, req.requestId, {
      id: path.draftId,
      updatedAt: draft.updatedAt,
      expiresAt: draft.expiresAt,
    });
  }

  @Post(':id/publish')
  @HttpCode(200)
  @ApiOperation({ summary: '创建者发布活动' })
  @ApiEnvelopeResponse(200, ActivityDto, '发布结果')
  publish(@Param() path: ActivityIdDto, @Req() req: RequestWithId) {
    return this.activities.publish(req.authUser!.id, path.id, req.requestId);
  }

  @Post(':id/end')
  @HttpCode(200)
  @ApiOperation({ summary: '创建者结束活动' })
  @ApiEnvelopeResponse(200, ActivityDto, '结束结果')
  end(@Param() path: ActivityIdDto, @Req() req: RequestWithId) {
    return this.activities.end(req.authUser!.id, path.id, req.requestId);
  }

  @Post(':id/archive')
  @HttpCode(200)
  @ApiOperation({ summary: '创建者归档已结束活动' })
  @ApiEnvelopeResponse(200, ActivityDto, '归档结果')
  archive(@Param() path: ActivityIdDto, @Req() req: RequestWithId) {
    return this.activities.archive(req.authUser!.id, path.id, req.requestId);
  }

  @Post(':id/reopen')
  @HttpCode(200)
  @ApiOperation({ summary: '创建者显式重开已结束活动，重置本轮开始时间与目标，保留历史记录' })
  @ApiEnvelopeResponse(200, ActivityDto, '重开结果')
  reopen(@Param() path: ActivityIdDto, @Body() body: ReopenActivityDto, @Req() req: RequestWithId) {
    return this.activities.reopen(req.authUser!.id, path.id, body, req.requestId);
  }
}
