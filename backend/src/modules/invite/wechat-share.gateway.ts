import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import type { EnvironmentVariables } from '../../config/environment';

export const WECHAT_SHARE_GATEWAY = 'WECHAT_SHARE_GATEWAY';
export interface WechatShareGateway {
  generateUrlLink(path: string, query: string, expiresAt: Date): Promise<string>;
  generateMiniCode(page: string, scene: string): Promise<Buffer>;
}

const unavailable = () =>
  new AppException(
    ErrorCode.WECHAT_SHARE_UNAVAILABLE,
    '微信分享暂不可用',
    HttpStatus.SERVICE_UNAVAILABLE,
  );
const rejected = () =>
  new AppException(ErrorCode.WECHAT_SHARE_REJECTED, '微信分享配置或目标无效', HttpStatus.CONFLICT);

@Injectable()
export class WechatShareHttpGateway implements WechatShareGateway {
  private token: string | null = null;
  private tokenExpiresAt = 0;
  private pendingToken: Promise<string> | null = null;

  constructor(private readonly config: ConfigService<EnvironmentVariables, true>) {}

  private async parseJson(response: Response): Promise<Record<string, unknown>> {
    const raw = await response.text();
    if (raw.length > 16_384) throw unavailable();
    try {
      const value: unknown = JSON.parse(raw);
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw unavailable();
      return value as Record<string, unknown>;
    } catch {
      throw unavailable();
    }
  }

  private async fetchToken(): Promise<string> {
    const appid = this.config.get('WECHAT_APP_ID', { infer: true });
    const secret = this.config.get('WECHAT_APP_SECRET', { infer: true });
    if (!appid || !secret) throw unavailable();
    const url = new URL('https://api.weixin.qq.com/cgi-bin/token');
    url.searchParams.set('grant_type', 'client_credential');
    url.searchParams.set('appid', appid);
    url.searchParams.set('secret', secret);
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
      if (!response.ok) throw unavailable();
      const data = await this.parseJson(response);
      if (
        typeof data.access_token !== 'string' ||
        data.access_token.length < 8 ||
        typeof data.expires_in !== 'number'
      )
        throw unavailable();
      this.token = data.access_token;
      this.tokenExpiresAt = Date.now() + Math.max(60, data.expires_in - 120) * 1000;
      return this.token;
    } catch {
      throw unavailable();
    }
  }

  private async accessToken(): Promise<string> {
    if (this.token && this.tokenExpiresAt > Date.now()) return this.token;
    if (!this.pendingToken)
      this.pendingToken = this.fetchToken().finally(() => {
        this.pendingToken = null;
      });
    return this.pendingToken;
  }

  private async post(path: string, body: Record<string, unknown>, retry = true): Promise<Response> {
    const token = await this.accessToken();
    const url = new URL(`https://api.weixin.qq.com${path}`);
    url.searchParams.set('access_token', token);
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(5000),
      });
    } catch {
      throw unavailable();
    }
    if (!response.ok) throw unavailable();
    const contentType = response.headers.get('content-type') ?? '';
    if (contentType.includes('json')) {
      const payload = await this.parseJson(response.clone());
      const code = payload.errcode;
      if ((code === 40001 || code === 42001) && retry) {
        this.token = null;
        this.tokenExpiresAt = 0;
        return this.post(path, body, false);
      }
      if (typeof code === 'number' && code !== 0) {
        // 85079：URL Link 要求小程序至少有一版正式线上版本（develop/trial 也不能绕过）。
        if (code === 85079)
          throw new AppException(
            ErrorCode.WECHAT_SHARE_REJECTED,
            '小程序尚未发布正式版，无法生成邀请链接',
            HttpStatus.CONFLICT,
          );
        // 41030 invalid page; 40165/40097/40099/40013 config rejects
        if ([40013, 41030, 40165, 40097, 40099].includes(code)) throw rejected();
        throw unavailable();
      }
    }
    return response;
  }

  async generateUrlLink(path: string, query: string, expiresAt: Date): Promise<string> {
    const response = await this.post('/wxa/generate_urllink', {
      path,
      query,
      is_expire: true,
      expire_type: 0,
      expire_time: Math.floor(expiresAt.getTime() / 1000),
      env_version: this.config.get('WECHAT_SHARE_ENV_VERSION', { infer: true }),
    });
    const data = await this.parseJson(response);
    if (typeof data.url_link !== 'string' || !/^https:\/\/[A-Za-z0-9.-]+\//.test(data.url_link))
      throw unavailable();
    return data.url_link;
  }

  async generateMiniCode(page: string, scene: string): Promise<Buffer> {
    const envVersion = this.config.get('WECHAT_SHARE_ENV_VERSION', { infer: true });
    // release 才强制校验线上路径；develop/trial 需允许未发布页生成联调码。
    const response = await this.post('/wxa/getwxacodeunlimit', {
      page,
      scene,
      width: 430,
      check_path: envVersion === 'release',
      env_version: envVersion,
    });
    const array = await response.arrayBuffer();
    if (array.byteLength < 32 || array.byteLength > 1_000_000) throw unavailable();
    const image = Buffer.from(array);
    const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const jpeg = image.length >= 3 && image[0] === 0xff && image[1] === 0xd8 && image[2] === 0xff;
    if (!image.subarray(0, 8).equals(png) && !jpeg) throw unavailable();
    return image;
  }
}
