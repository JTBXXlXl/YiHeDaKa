import { Body, Controller, Get, HttpCode, Param, Post, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { IsString, Matches } from 'class-validator';
import { miniProgramApiPath } from '../../common/http/api-paths';
import type { RequestWithId } from '../../common/http/request-id.middleware';
import { ApiEnvelopeResponse } from '../../common/openapi/api-response.decorators';
import { ApiErrorEnvelopeDto } from '../../common/openapi/api-envelope.dto';
import { AccessGuard } from '../auth/access.guard';
import { InviteCarrierRequestDto, InviteIdDto } from './invite.dto';
import { InviteCarrierService } from './invite-carrier.service';

class AssetPathDto {
  @ApiProperty() @IsString() @Matches(/^[A-Za-z0-9_-]{32}$/) assetId!: string;
}
class CardResultDto {
  @ApiProperty() inviteId!: string;
  @ApiProperty() channelId!: string;
  @ApiProperty() title!: string;
  @ApiProperty() path!: string;
  @ApiProperty() expiresAt!: Date;
}
class LinkResultDto {
  @ApiProperty() inviteId!: string;
  @ApiProperty() channelId!: string;
  @ApiProperty() urlLink!: string;
  @ApiProperty() expiresAt!: Date;
}
class MiniCodeResultDto {
  @ApiProperty() inviteId!: string;
  @ApiProperty() channelId!: string;
  @ApiProperty() assetPath!: string;
  @ApiProperty() assetExpiresAt!: Date;
}
class PosterResultDto {
  @ApiProperty() inviteId!: string;
  @ApiProperty() channelId!: string;
  @ApiProperty() title!: string;
  @ApiProperty() qrAssetPath!: string;
  @ApiProperty() assetExpiresAt!: Date;
}

@ApiTags('invite-carriers')
@ApiBearerAuth()
@ApiResponse({ status: 400, type: ApiErrorEnvelopeDto })
@ApiResponse({ status: 401, type: ApiErrorEnvelopeDto })
@ApiResponse({ status: 404, type: ApiErrorEnvelopeDto })
@ApiResponse({ status: 409, type: ApiErrorEnvelopeDto })
@ApiResponse({ status: 503, type: ApiErrorEnvelopeDto })
@UseGuards(AccessGuard)
@Controller(miniProgramApiPath('invites'))
export class InviteCarrierController {
  constructor(private readonly carriers: InviteCarrierService) {}

  @Post(':id/carriers/card')
  @HttpCode(200)
  @ApiOperation({ summary: '获取微信分享卡片配置，创建者提供邀请码' })
  @ApiEnvelopeResponse(200, CardResultDto, '微信卡片')
  card(
    @Param() path: InviteIdDto,
    @Body() body: InviteCarrierRequestDto,
    @Req() req: RequestWithId,
  ) {
    return this.carriers.card(req.authUser!.id, path.id, body.code, body.channelCode);
  }

  @Post(':id/carriers/url-link')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: '生成与邀请期限对齐的微信 URL Link' })
  @ApiEnvelopeResponse(200, LinkResultDto, 'URL Link')
  urlLink(
    @Param() path: InviteIdDto,
    @Body() body: InviteCarrierRequestDto,
    @Req() req: RequestWithId,
  ) {
    return this.carriers.urlLink(req.authUser!.id, path.id, body.code, body.channelCode);
  }

  @Post(':id/carriers/mini-code')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: '生成微信小程序码并返回短期素材路径' })
  @ApiEnvelopeResponse(200, MiniCodeResultDto, '小程序码')
  miniCode(
    @Param() path: InviteIdDto,
    @Body() body: InviteCarrierRequestDto,
    @Req() req: RequestWithId,
  ) {
    return this.carriers.miniCode(req.authUser!.id, path.id, body.code, body.channelCode);
  }

  @Post(':id/carriers/poster')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: '返回海报 Canvas 配置和短期二维码素材路径' })
  @ApiEnvelopeResponse(200, PosterResultDto, '海报配置')
  poster(
    @Param() path: InviteIdDto,
    @Body() body: InviteCarrierRequestDto,
    @Req() req: RequestWithId,
  ) {
    return this.carriers.poster(req.authUser!.id, path.id, body.code, body.channelCode);
  }

  @Get('assets/:assetId')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({ summary: '鉴权下载短期二维码图片（PNG/JPEG）；不可缓存' })
  @ApiResponse({
    status: 200,
    content: {
      'image/png': { schema: { type: 'string', format: 'binary' } },
      'image/jpeg': { schema: { type: 'string', format: 'binary' } },
    },
  })
  async asset(@Param() path: AssetPathDto, @Req() req: RequestWithId, @Res() res: Response) {
    const image = await this.carriers.asset(req.authUser!.id, path.assetId);
    const jpeg = image.length >= 3 && image[0] === 0xff && image[1] === 0xd8 && image[2] === 0xff;
    res.setHeader('Content-Type', jpeg ? 'image/jpeg' : 'image/png');
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(image);
  }
}
