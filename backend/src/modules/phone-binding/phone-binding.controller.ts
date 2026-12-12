import { Throttle } from '@nestjs/throttler';
import { Body, Controller, Delete, Get, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ErrorCode } from '../../common/errors/error-codes';
import { miniProgramApiPath } from '../../common/http/api-paths';
import type { RequestWithId } from '../../common/http/request-id.middleware';
import {
  ApiEnvelopeResponse,
  ApiErrorResponse,
} from '../../common/openapi/api-response.decorators';
import { AccessGuard } from '../auth/access.guard';
import {
  PhoneBindingDto,
  ReplacePhoneBindingDto,
  UnbindPhoneDto,
  WechatPhoneCodeDto,
} from './phone-binding.dto';
import { PhoneBindingService } from './phone-binding.service';

@ApiTags('phone-binding')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@Throttle({ default: { limit: 30, ttl: 60_000 }, session: { limit: 10, ttl: 60_000 } })
@Controller(miniProgramApiPath('me'))
export class PhoneBindingController {
  constructor(private readonly phoneBinding: PhoneBindingService) {}

  @Get('phone-binding')
  @ApiOperation({ summary: '查询本人手机号绑定状态（仅返回脱敏号码）' })
  @ApiEnvelopeResponse(200, PhoneBindingDto, '绑定状态')
  get(@Req() request: RequestWithId) {
    return this.phoneBinding.get(request.authUser!.id);
  }

  @Post('phone-bindings/wechat')
  @HttpCode(200)
  @ApiOperation({ summary: '使用微信动态 code 首次绑定手机号' })
  @ApiEnvelopeResponse(200, PhoneBindingDto, '绑定成功')
  @ApiErrorResponse(401, ErrorCode.WECHAT_PHONE_CODE_INVALID, '动态 code 无效或已使用')
  @ApiErrorResponse(409, ErrorCode.PHONE_ALREADY_BOUND, '当前账号已有有效绑定')
  bind(@Body() body: WechatPhoneCodeDto, @Req() request: RequestWithId) {
    return this.phoneBinding.bind(request.authUser!.id, body.code, request.requestId);
  }

  @Post('phone-bindings/replace')
  @HttpCode(200)
  @ApiOperation({ summary: '再次微信授权后换绑手机号' })
  @ApiEnvelopeResponse(200, PhoneBindingDto, '换绑成功')
  @ApiErrorResponse(409, ErrorCode.PHONE_BOUND_TO_ANOTHER_ACCOUNT, '手机号已绑定其他账号')
  replace(@Body() body: ReplacePhoneBindingDto, @Req() request: RequestWithId) {
    return this.phoneBinding.replace(
      request.authUser!.id,
      body.code,
      request.requestId,
      body.reason,
    );
  }

  @Delete('phone-binding')
  @HttpCode(200)
  @ApiOperation({ summary: '解绑本人手机号；当前有效会话即为重新验证' })
  @ApiEnvelopeResponse(200, PhoneBindingDto, '解绑成功')
  @ApiErrorResponse(409, ErrorCode.PHONE_UNBIND_BLOCKED, '存在群主/管理员/活动要求等阻断条件')
  unbind(@Body() body: UnbindPhoneDto, @Req() request: RequestWithId) {
    return this.phoneBinding.unbind(request.authUser!.id, request.requestId, body.reason);
  }
}
