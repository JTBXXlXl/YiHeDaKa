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
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOperation,
  ApiProperty,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { miniProgramApiPath } from '../../common/http/api-paths';
import type { RequestWithId } from '../../common/http/request-id.middleware';
import { ApiEnvelopeResponse } from '../../common/openapi/api-response.decorators';
import { ApiErrorEnvelopeDto } from '../../common/openapi/api-envelope.dto';
import { AccessGuard } from '../auth/access.guard';
import { ActivityDto } from '../activity/activity.dto';
import { TemplateService } from './template.service';
import {
  CreateFromTemplateDto,
  CreateTemplateDto,
  TemplateDto,
  TemplateListDto,
  TemplatePageDto,
  TemplatePathDto,
  UpdateTemplateDto,
} from './template.dto';

class CategoryDto {
  @ApiProperty() id!: string;
  @ApiProperty() code!: string;
  @ApiProperty() name!: string;
  @ApiProperty() displayOrder!: number;
}
class CategoryListDto {
  @ApiProperty({ type: [CategoryDto] }) items!: CategoryDto[];
}

class TemplateEditDraftPathDto extends TemplatePathDto {
  @IsUUID() draftId!: string;
}

class TemplateCreateDraftPathDto {
  @IsUUID() draftId!: string;
}

const hiddenDraft = () =>
  new AppException(ErrorCode.RESOURCE_NOT_FOUND, '修改稿不存在', HttpStatus.NOT_FOUND);

@ApiTags('activity-templates')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@ApiResponse({ status: 400, type: ApiErrorEnvelopeDto })
@ApiResponse({ status: 401, type: ApiErrorEnvelopeDto })
@ApiResponse({ status: 403, type: ApiErrorEnvelopeDto })
@ApiResponse({ status: 404, type: ApiErrorEnvelopeDto })
@ApiResponse({ status: 409, type: ApiErrorEnvelopeDto })
@Controller(miniProgramApiPath(''))
export class TemplateController {
  constructor(
    private readonly templates: TemplateService,
    private readonly drafts: ContentSafetyDraftService,
  ) {}

  private async createDraft(userId: string, draftId: string) {
    const draft = await this.drafts.detail(userId, draftId);
    if (draft.kind !== 'TEMPLATE_EDIT' || draft.targetId !== null) throw hiddenDraft();
    const snapshot = draft.snapshot;
    if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) throw hiddenDraft();
    const key = (snapshot as Record<string, unknown>).creationKey;
    if (typeof key !== 'string' || !/^[A-Za-z0-9._-]{8,80}$/.test(key)) throw hiddenDraft();
    return { draft, key };
  }

  @Get('template-categories')
  @ApiOperation({ summary: '查询启用的模板分类' })
  @ApiEnvelopeResponse(200, CategoryListDto, '分类列表')
  categories() {
    return this.templates.categories();
  }

  @Get('activity-templates')
  @ApiOperation({ summary: '按权限、范围、分类和活动类型查询模板' })
  @ApiEnvelopeResponse(200, TemplatePageDto, '模板列表')
  list(@Query() query: TemplateListDto, @Req() req: RequestWithId) {
    return this.templates.list(req.authUser!.id, query);
  }

  @Get('activity-templates/:id')
  @ApiOperation({ summary: '查询可见模板详情及规则快照' })
  @ApiEnvelopeResponse(200, TemplateDto, '模板详情')
  get(@Param() path: TemplatePathDto, @Req() req: RequestWithId) {
    return this.templates.get(req.authUser!.id, path.id);
  }

  @Post('activity-templates')
  @ApiHeader({ name: 'Idempotency-Key', required: true, description: '8–80 位；创建重试复用原键' })
  @ApiOperation({ summary: '创建个人或群组模板；用户端禁止创建 OFFICIAL' })
  @ApiEnvelopeResponse(201, TemplateDto, '模板')
  create(
    @Body() body: CreateTemplateDto,
    @Headers('idempotency-key') key: string | undefined,
    @Req() req: RequestWithId,
  ) {
    return this.templates.create(req.authUser!.id, body, req.requestId, key);
  }

  @Post('activity-templates/drafts/:draftId/update')
  @HttpCode(200)
  async editCreateDraft(
    @Param() path: TemplateCreateDraftPathDto,
    @Body() body: CreateTemplateDto,
    @Req() req: RequestWithId,
  ) {
    const userId = req.authUser!.id;
    const { key } = await this.createDraft(userId, path.draftId);
    await this.templates.assertCanCreate(userId, body);
    await this.drafts.replaceTemplateCreate(userId, path.draftId, { ...body, creationKey: key });
    return this.drafts.detail(userId, path.draftId);
  }

  @Post('activity-templates/drafts/:draftId/retry')
  @HttpCode(200)
  async retryCreateDraft(@Param() path: TemplateCreateDraftPathDto, @Req() req: RequestWithId) {
    const userId = req.authUser!.id;
    const { draft, key } = await this.createDraft(userId, path.draftId);
    const values = { ...(draft.snapshot as Record<string, unknown>) };
    delete values.creationKey;
    const body = plainToInstance(CreateTemplateDto, values);
    if (validateSync(body, { whitelist: true, forbidNonWhitelisted: true }).length)
      throw hiddenDraft();
    return this.templates.create(userId, body, req.requestId, key, {
      id: path.draftId,
      updatedAt: draft.updatedAt,
      expiresAt: draft.expiresAt,
    });
  }

  @Post('activity-templates/:id/update')
  @HttpCode(200)
  @ApiOperation({ summary: '本人或群组管理员修改模板' })
  @ApiEnvelopeResponse(200, TemplateDto, '模板')
  update(
    @Param() path: TemplatePathDto,
    @Body() body: UpdateTemplateDto,
    @Req() req: RequestWithId,
  ) {
    return this.templates.update(req.authUser!.id, path.id, body, req.requestId);
  }

  @Post('activity-templates/:id/drafts/:draftId/update')
  @HttpCode(200)
  async editDraft(
    @Param() path: TemplateEditDraftPathDto,
    @Body() body: UpdateTemplateDto,
    @Req() req: RequestWithId,
  ) {
    const userId = req.authUser!.id;
    await this.templates.assertCanEdit(userId, path.id);
    await this.drafts.replaceTemplateEdit(userId, path.draftId, path.id, body);
    return this.drafts.detail(userId, path.draftId);
  }

  @Post('activity-templates/:id/drafts/:draftId/retry')
  @HttpCode(200)
  async retryDraft(@Param() path: TemplateEditDraftPathDto, @Req() req: RequestWithId) {
    const userId = req.authUser!.id;
    const draft = await this.drafts.detail(userId, path.draftId);
    if (draft.kind !== 'TEMPLATE_EDIT' || draft.targetId !== path.id) throw hiddenDraft();
    const snapshot = draft.snapshot;
    if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) throw hiddenDraft();
    if (Object.values(snapshot).some((value) => value === null)) throw hiddenDraft();
    const body = plainToInstance(UpdateTemplateDto, snapshot);
    if (
      !Object.keys(body).length ||
      validateSync(body, { whitelist: true, forbidNonWhitelisted: true }).length
    )
      throw hiddenDraft();
    return this.templates.update(userId, path.id, body, req.requestId, {
      id: path.draftId,
      updatedAt: draft.updatedAt,
      expiresAt: draft.expiresAt,
    });
  }

  @Post('activity-templates/:id/archive')
  @HttpCode(200)
  @ApiOperation({ summary: '本人或群组管理员归档模板' })
  @ApiEnvelopeResponse(200, TemplateDto, '归档结果')
  archive(@Param() path: TemplatePathDto, @Req() req: RequestWithId) {
    return this.templates.archive(req.authUser!.id, path.id, req.requestId);
  }

  @Post('activity-templates/:id/create-activity')
  @HttpCode(200)
  @ApiHeader({ name: 'Idempotency-Key', required: true, description: '8–80 位；重试沿用原键' })
  @ApiOperation({ summary: '复制模板规则创建个人打卡或计划任务草稿，使用次数与草稿原子提交' })
  @ApiEnvelopeResponse(200, ActivityDto, '活动草稿')
  createActivity(
    @Param() path: TemplatePathDto,
    @Body() body: CreateFromTemplateDto,
    @Headers('idempotency-key') key: string | undefined,
    @Req() req: RequestWithId,
  ) {
    return this.templates.createActivity(req.authUser!.id, path.id, body, req.requestId, key);
  }
}
