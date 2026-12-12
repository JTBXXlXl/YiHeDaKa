import { Throttle } from '@nestjs/throttler';
import { Body, Controller, Get, Headers, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { RequestWithId } from '../../common/http/request-id.middleware';
import { miniProgramApiPath } from '../../common/http/api-paths';
import {
  ApiEnvelopeResponse,
  ApiErrorResponse,
} from '../../common/openapi/api-response.decorators';
import { ErrorCode } from '../../common/errors/error-codes';
import { AuthService } from './auth.service';
import { AuthTokensDto, AuthUserDto, RefreshTokenDto, WechatLoginDto } from './auth.dto';
import { AccessGuard, accessTokenFromHeader } from './access.guard';

@ApiTags('auth')
@Controller(miniProgramApiPath('auth'))
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Throttle({ default: { limit: 10, ttl: 60_000 }, session: { limit: 10, ttl: 60_000 } })
  @Post('wechat-login')
  @HttpCode(200)
  @ApiOperation({ summary: '微信一次性 code 登录并创建会话' })
  @ApiEnvelopeResponse(200, AuthTokensDto, '登录成功')
  @ApiErrorResponse(400, ErrorCode.VALIDATION_FAILED, '请求参数校验失败')
  @ApiErrorResponse(401, ErrorCode.WECHAT_CODE_INVALID, '微信 code 无效或已使用')
  @ApiErrorResponse(403, ErrorCode.ACCOUNT_DISABLED, '账号不可用')
  @ApiErrorResponse(503, ErrorCode.WECHAT_LOGIN_UNAVAILABLE, '微信服务暂不可用')
  login(@Body() body: WechatLoginDto, @Req() request: RequestWithId): Promise<AuthTokensDto> {
    return this.auth.login(body.code, request.requestId);
  }

  @Throttle({ default: { limit: 60, ttl: 60_000 }, session: { limit: 30, ttl: 60_000 } })
  @Post('refresh')
  @HttpCode(200)
  @ApiOperation({ summary: '轮换 access/refresh token；旧 refresh token 立即失效' })
  @ApiEnvelopeResponse(200, AuthTokensDto, '刷新成功')
  @ApiErrorResponse(400, ErrorCode.VALIDATION_FAILED, '请求参数校验失败')
  @ApiErrorResponse(401, ErrorCode.SESSION_INVALID, '登录会话失效')
  @ApiErrorResponse(403, ErrorCode.ACCOUNT_DISABLED, '账号不可用')
  refresh(@Body() body: RefreshTokenDto, @Req() request: RequestWithId): Promise<AuthTokensDto> {
    return this.auth.refresh(body.refreshToken, request.requestId);
  }

  @Post('logout')
  @HttpCode(200)
  @UseGuards(AccessGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: '注销当前会话' })
  @ApiEnvelopeResponse(200, AuthUserDto, '会话已注销')
  @ApiErrorResponse(401, ErrorCode.SESSION_INVALID, '登录会话失效')
  async logout(
    @Headers('authorization') authorization: string | undefined,
    @Req() request: RequestWithId,
  ) {
    await this.auth.logout(accessTokenFromHeader(authorization), request.requestId);
    return { id: request.authUser!.id, status: request.authUser!.status };
  }

  @Get('me')
  @UseGuards(AccessGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: '查询当前登录账号状态' })
  @ApiEnvelopeResponse(200, AuthUserDto, '当前账号')
  @ApiErrorResponse(401, ErrorCode.SESSION_INVALID, '登录会话失效')
  me(@Req() request: RequestWithId): AuthUserDto {
    return request.authUser!;
  }
}
