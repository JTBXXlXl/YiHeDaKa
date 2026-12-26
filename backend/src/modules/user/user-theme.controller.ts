import { Body, Controller, Get, HttpCode, Put, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { miniProgramApiPath } from '../../common/http/api-paths';
import type { RequestWithId } from '../../common/http/request-id.middleware';
import { ApiEnvelopeResponse } from '../../common/openapi/api-response.decorators';
import { AccessGuard } from '../auth/access.guard';
import { UserThemeDto } from './user-theme.dto';
import { UserThemeService } from './user-theme.service';

@ApiTags('user-theme')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@Controller(miniProgramApiPath('me/theme'))
export class UserThemeController {
  constructor(private readonly themes: UserThemeService) {}

  @Get()
  @ApiOperation({ summary: '读取本人主题偏好' })
  @ApiEnvelopeResponse(200, UserThemeDto, '主题偏好')
  get(@Req() request: RequestWithId) {
    return this.themes.get(request.authUser!.id);
  }

  @Put()
  @HttpCode(200)
  @ApiOperation({ summary: '保存本人主题偏好' })
  @ApiEnvelopeResponse(200, UserThemeDto, '主题已保存')
  save(@Body() body: UserThemeDto, @Req() request: RequestWithId) {
    return this.themes.save(request.authUser!.id, body.themeId, request.requestId);
  }
}
