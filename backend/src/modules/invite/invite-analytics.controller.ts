import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsOptional, IsString, IsUUID, Matches } from 'class-validator';
import { miniProgramApiPath } from '../../common/http/api-paths';
import type { RequestWithId } from '../../common/http/request-id.middleware';
import { ApiEnvelopeResponse } from '../../common/openapi/api-response.decorators';
import { ApiErrorEnvelopeDto } from '../../common/openapi/api-envelope.dto';
import { AccessGuard } from '../auth/access.guard';
import { InviteIdDto } from './invite.dto';
import { InviteAnalyticsService } from './invite-analytics.service';

class InviteEventTokenDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @Matches(/^[A-Za-z0-9_-]{43}$/) code?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Matches(/^[A-Za-z0-9_-]{22}$/) scene?: string;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() channelId?: string;
}
class AcceptedDto {
  @ApiProperty() accepted!: boolean;
  @ApiProperty() eventId!: string;
}
class StatisticsDto {
  @ApiProperty() inviteId!: string;
  @ApiProperty({ type: 'array', items: { type: 'object' } }) channels!: object[];
  @ApiProperty() unattributed!: object;
}

@ApiTags('invite-analytics')
@ApiResponse({ status: 400, type: ApiErrorEnvelopeDto })
@ApiResponse({ status: 404, type: ApiErrorEnvelopeDto })
@Controller(miniProgramApiPath('invites'))
export class InviteAnalyticsController {
  constructor(private readonly analytics: InviteAnalyticsService) {}

  @Post(':id/events/open')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({
    summary: '匿名记录一次邀请打开；不保存用户、设备或跨场景会话 ID；需要 Idempotency-Key',
  })
  @ApiEnvelopeResponse(200, AcceptedDto, '事件已接受')
  open(
    @Param() path: InviteIdDto,
    @Body() body: InviteEventTokenDto,
    @Headers('idempotency-key') key: string,
  ) {
    return this.analytics.record(path.id, body, 'OPEN', key);
  }

  @Post(':id/events/login')
  @HttpCode(200)
  @UseGuards(AccessGuard)
  @ApiBearerAuth()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({ summary: '登录后记录邀请上下文中的 LOGIN；需要 Idempotency-Key' })
  @ApiEnvelopeResponse(200, AcceptedDto, '事件已接受')
  login(
    @Param() path: InviteIdDto,
    @Body() body: InviteEventTokenDto,
    @Headers('idempotency-key') key: string,
    @Req() req: RequestWithId,
  ) {
    return this.analytics.record(path.id, body, 'LOGIN', key, req.authUser!.id);
  }

  @Get(':id/statistics')
  @UseGuards(AccessGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: '邀请创建者查看可重算的渠道事件统计' })
  @ApiEnvelopeResponse(200, StatisticsDto, '渠道统计')
  statistics(@Param() path: InviteIdDto, @Req() req: RequestWithId) {
    return this.analytics.statistics(req.authUser!.id, path.id);
  }
}
