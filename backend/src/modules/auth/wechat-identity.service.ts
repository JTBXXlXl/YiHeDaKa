import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import type { EnvironmentVariables } from '../../config/environment';

export interface WechatIdentity {
  openid: string;
  unionid?: string;
}

@Injectable()
export class WechatIdentityService {
  constructor(private readonly config: ConfigService<EnvironmentVariables, true>) {}

  async exchange(code: string): Promise<WechatIdentity> {
    const nodeEnv = this.config.get('NODE_ENV', { infer: true });
    // Non-production FE/联调: accept local:<id>[.nonce] even when real AppID/Secret exist
    // (credentials are required for invite carriers; login still needs a local bypass).
    const local = /^local:([A-Za-z0-9_-]{1,64})(?:\.([A-Za-z0-9_-]{8,80}))?$/.exec(code);
    if (local && nodeEnv !== 'production') {
      return { openid: `local_${local[1]}` };
    }

    const appid = this.config.get('WECHAT_APP_ID', { infer: true });
    const secret = this.config.get('WECHAT_APP_SECRET', { infer: true });
    if (!appid || !secret) {
      throw new AppException(
        ErrorCode.WECHAT_LOGIN_UNAVAILABLE,
        '微信登录暂不可用',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    const url = new URL('https://api.weixin.qq.com/sns/jscode2session');
    url.searchParams.set('appid', appid);
    url.searchParams.set('secret', secret);
    url.searchParams.set('js_code', code);
    url.searchParams.set('grant_type', 'authorization_code');
    let payload: unknown;
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
      if (!response.ok) throw new Error('WECHAT_HTTP_ERROR');
      payload = await response.json();
    } catch {
      throw new AppException(
        ErrorCode.WECHAT_LOGIN_UNAVAILABLE,
        '微信登录暂不可用',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    if (!payload || typeof payload !== 'object') {
      throw new AppException(
        ErrorCode.WECHAT_LOGIN_UNAVAILABLE,
        '微信登录暂不可用',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    const body = payload as Record<string, unknown>;
    if (body.errcode === 40029 || body.errcode === 40163) {
      throw new AppException(
        ErrorCode.WECHAT_CODE_INVALID,
        '微信登录凭证无效',
        HttpStatus.UNAUTHORIZED,
      );
    }
    if (body.errcode !== undefined && body.errcode !== 0) {
      throw new AppException(
        ErrorCode.WECHAT_LOGIN_UNAVAILABLE,
        '微信登录暂不可用',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    if (
      typeof body.openid !== 'string' ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(body.openid) ||
      typeof body.session_key !== 'string' ||
      body.session_key.length === 0 ||
      (body.unionid !== undefined &&
        (typeof body.unionid !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(body.unionid)))
    ) {
      throw new AppException(
        ErrorCode.WECHAT_LOGIN_UNAVAILABLE,
        '微信登录暂不可用',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    return { openid: body.openid, ...(body.unionid ? { unionid: body.unionid } : {}) };
  }
}
