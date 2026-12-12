import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Req,
  UseGuards,
  HttpStatus,
} from '@nestjs/common';
import { IsUUID } from 'class-validator';
import { AppException } from '../../common/errors/app.exception';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ErrorCode } from '../../common/errors/error-codes';
import { miniProgramApiPath } from '../../common/http/api-paths';
import type { RequestWithId } from '../../common/http/request-id.middleware';
import {
  ApiEnvelopeResponse,
  ApiErrorResponse,
} from '../../common/openapi/api-response.decorators';
import { AccessGuard } from '../auth/access.guard';
import { UpdateUserProfileDto, UserProfileDto } from './user.dto';
import { UserProfileService } from './user-profile.service';
import { ContentSafetyDraftService } from '../content-safety/content-safety-draft.service';

class ProfileDraftPathDto {
  @IsUUID() id!: string;
}
const hiddenDraft = () =>
  new AppException(ErrorCode.RESOURCE_NOT_FOUND, '修改稿不存在', HttpStatus.NOT_FOUND);

@ApiTags('user-profile')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@Controller(miniProgramApiPath('me'))
export class UserController {
  constructor(
    private readonly profiles: UserProfileService,
    private readonly drafts: ContentSafetyDraftService,
  ) {}

  @Get('profile')
  @ApiOperation({ summary: '查询本人资料（昵称、头像、简介）' })
  @ApiEnvelopeResponse(200, UserProfileDto, '个人资料')
  @ApiErrorResponse(401, ErrorCode.SESSION_INVALID, '登录会话无效')
  get(@Req() request: RequestWithId) {
    return this.profiles.get(request.authUser!.id);
  }

  @Put('profile')
  @HttpCode(200)
  @ApiOperation({ summary: '更新本人资料（昵称、头像、简介）' })
  @ApiEnvelopeResponse(200, UserProfileDto, '已更新')
  @ApiErrorResponse(400, ErrorCode.VALIDATION_FAILED, '资料校验未通过')
  @ApiErrorResponse(401, ErrorCode.SESSION_INVALID, '登录会话无效')
  update(@Body() body: UpdateUserProfileDto, @Req() request: RequestWithId) {
    return this.profiles.update(request.authUser!.id, body);
  }

  @Put('profile/drafts/:id')
  async editDraft(
    @Param() path: ProfileDraftPathDto,
    @Body() body: UpdateUserProfileDto,
    @Req() request: RequestWithId,
  ) {
    await this.drafts.replaceProfile(request.authUser!.id, path.id, body);
    return this.drafts.detail(request.authUser!.id, path.id);
  }

  @Post('profile/drafts/:id/retry')
  @HttpCode(200)
  async retryDraft(@Param() path: ProfileDraftPathDto, @Req() request: RequestWithId) {
    const userId = request.authUser!.id;
    const draft = await this.drafts.detail(userId, path.id);
    if (draft.kind !== 'PROFILE_EDIT' || draft.targetId !== userId) throw hiddenDraft();
    const snapshot = draft.snapshot;
    if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) throw hiddenDraft();
    const values = snapshot as Record<string, unknown>;
    if (
      !Object.keys(values).length ||
      Object.keys(values).some((key) => !['nickname', 'bio', 'avatarUrl'].includes(key)) ||
      (values.nickname !== undefined && typeof values.nickname !== 'string') ||
      (values.bio !== undefined && values.bio !== null && typeof values.bio !== 'string') ||
      (values.avatarUrl !== undefined &&
        values.avatarUrl !== null &&
        typeof values.avatarUrl !== 'string')
    )
      throw hiddenDraft();
    return this.profiles.update(userId, values as UpdateUserProfileDto, {
      id: path.id,
      updatedAt: draft.updatedAt,
      expiresAt: draft.expiresAt,
    });
  }
}
