import {
  Body,
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { createHash } from 'node:crypto';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, IsUrl, MaxLength } from 'class-validator';
import { ConfigService } from '@nestjs/config';
import { staffApiPath } from '../../common/http/api-paths';
import type { EnvironmentVariables } from '../../config/environment';
import { PrismaService } from '../../database/prisma.service';
import { AccessGuard } from '../auth/access.guard';
import { PlatformRoleService } from '../platform/platform-role.service';
import type { RequestWithId } from '../../common/http/request-id.middleware';

class ProbeBodyDto {
  @IsOptional()
  @IsString()
  @MaxLength(128)
  openid?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  content?: string;

  @IsOptional()
  @IsUrl({ require_tld: false })
  @MaxLength(2000)
  mediaUrl?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @IsIn([1, 2])
  mediaType?: 1 | 2;
}

type Json = Record<string, unknown>;

@ApiTags('staff-content-safety-probe')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@Controller(staffApiPath('content-safety/probe'))
export class StaffContentSafetyProbeController {
  private token: string | null = null;
  private expiresAt = 0;

  constructor(
    private readonly config: ConfigService<EnvironmentVariables, true>,
    private readonly db: PrismaService,
    private readonly roles: PlatformRoleService,
  ) {}

  private assertProbeEnabled(actorId: string) {
    if (process.env.WECHAT_CONTENT_SAFETY_PROBE !== '1') {
      throw new HttpException(
        {
          code: 'PROBE_DISABLED',
          message: 'Set WECHAT_CONTENT_SAFETY_PROBE=1 to enable this diagnostic endpoint',
        },
        HttpStatus.NOT_FOUND,
      );
    }
    return this.roles.requireAny(actorId, ['PLATFORM_SUPER'], '仅平台超管可探测内容安全接口');
  }

  private mask(value: string | null | undefined) {
    if (!value) return null;
    return `${value.slice(0, 4)}…(${createHash('sha256').update(value).digest('hex').slice(0, 12)})`;
  }

  private async json(response: Response): Promise<Json> {
    const raw = await response.text();
    try {
      const value: unknown = JSON.parse(raw);
      if (!value || typeof value !== 'object' || Array.isArray(value)) return { parse_error: true };
      return value as Json;
    } catch {
      return { parse_error: true, http_status: response.status };
    }
  }

  private async accessToken(): Promise<string> {
    if (this.token && this.expiresAt > Date.now()) return this.token;
    const appid = this.config.get('WECHAT_APP_ID', { infer: true });
    const secret = this.config.get('WECHAT_APP_SECRET', { infer: true });
    if (!appid || !secret) throw new HttpException('missing wechat credentials', HttpStatus.BAD_GATEWAY);
    const url = new URL('https://api.weixin.qq.com/cgi-bin/token');
    url.searchParams.set('grant_type', 'client_credential');
    url.searchParams.set('appid', appid);
    url.searchParams.set('secret', secret);
    const data = await this.json(await fetch(url, { signal: AbortSignal.timeout(8000) }));
    if (typeof data.access_token !== 'string' || typeof data.expires_in !== 'number') {
      throw new HttpException(
        { code: 'TOKEN_FAILED', errcode: data.errcode, errmsg: data.errmsg },
        HttpStatus.BAD_GATEWAY,
      );
    }
    this.token = data.access_token;
    this.expiresAt = Date.now() + Math.max(60, data.expires_in - 120) * 1000;
    return this.token;
  }

  private async post(path: string, body: Json): Promise<Json> {
    const url = new URL(`https://api.weixin.qq.com${path}`);
    url.searchParams.set('access_token', await this.accessToken());
    return this.json(
      await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(10000),
      }),
    );
  }

  private sanitize(data: Json) {
    return {
      errcode: data.errcode ?? null,
      errmsg: typeof data.errmsg === 'string' ? data.errmsg : null,
      suggest:
        data.result && typeof data.result === 'object' && !Array.isArray(data.result)
          ? ((data.result as Json).suggest ?? null)
          : null,
      label:
        data.result && typeof data.result === 'object' && !Array.isArray(data.result)
          ? ((data.result as Json).label ?? null)
          : null,
      trace_id: typeof data.trace_id === 'string' ? data.trace_id : null,
      risk_rank: typeof data.risk_rank === 'number' ? data.risk_rank : null,
    };
  }

  @Get('status')
  @ApiOperation({ summary: '诊断开关与凭证是否配置（不调用微信）' })
  async status(@Req() request: RequestWithId) {
    await this.assertProbeEnabled(request.authUser!.id);
    return {
      probeEnabled: true,
      appIdMasked: this.mask(this.config.get('WECHAT_APP_ID', { infer: true })),
      contentSafetyMode: this.config.get('WECHAT_CONTENT_SAFETY_MODE', { infer: true }),
      hasSecret: Boolean(this.config.get('WECHAT_APP_SECRET', { infer: true })),
    };
  }

  @Post('run')
  @ApiOperation({ summary: '探测 msg_sec_check / media_check_async / getuserriskrank' })
  async run(@Body() body: ProbeBodyDto, @Req() request: RequestWithId) {
    await this.assertProbeEnabled(request.authUser!.id);
    let openid = body.openid?.trim() || '';
    if (!openid) {
      const user = await this.db.user.findFirst({
        where: { status: 'ACTIVE', NOT: { openid: { startsWith: 'local_' } } },
        orderBy: { updatedAt: 'desc' },
        select: { openid: true },
      });
      openid = user?.openid || '';
    }
    if (!openid) {
      throw new HttpException('no openid available for probe', HttpStatus.BAD_REQUEST);
    }

    const content = body.content?.trim() || '你好，这是一条内容安全联调测试文本。';
    const mediaUrl =
      body.mediaUrl ||
      'https://developers.weixin.qq.com/miniprogram/assets/images/head_global_z_@all.png';
    const mediaType = body.mediaType ?? 2;
    const appid = this.config.get('WECHAT_APP_ID', { infer: true });

    const msg = this.sanitize(
      await this.post('/wxa/msg_sec_check', {
        version: 2,
        openid,
        scene: 1,
        content,
      }),
    );
    const media = this.sanitize(
      await this.post('/wxa/media_check_async', {
        version: 2,
        openid,
        scene: 1,
        media_type: mediaType,
        media_url: mediaUrl,
      }),
    );
    const risk = this.sanitize(
      await this.post('/wxa/getuserriskrank', {
        appid,
        openid,
        scene: 2,
        client_ip: '127.0.0.1',
        is_test: true,
      }),
    );

    return {
      openidMasked: this.mask(openid),
      probes: {
        msg_sec_check: msg,
        media_check_async: media,
        getuserriskrank: risk,
      },
      notes: [
        'media_check_async errcode=0 only means accepted; final result needs message push callback',
        'getuserriskrank 48001 means account capability not enabled',
      ],
    };
  }
}
