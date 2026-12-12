import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import type { EnvironmentVariables } from '../../config/environment';

export interface WechatPhoneNumber {
  countryCode: string;
  purePhoneNumber: string;
}

@Injectable()
export class WechatPhoneService {
  constructor(private readonly config: ConfigService<EnvironmentVariables, true>) {}

  async exchange(code: string): Promise<WechatPhoneNumber> {
    const appid = this.config.get('WECHAT_APP_ID', { infer: true });
    const secret = this.config.get('WECHAT_APP_SECRET', { infer: true });
    if (!appid || !secret) throw this.unavailable();
    try {
      const tokenUrl = new URL('https://api.weixin.qq.com/cgi-bin/token');
      tokenUrl.searchParams.set('grant_type', 'client_credential');
      tokenUrl.searchParams.set('appid', appid);
      tokenUrl.searchParams.set('secret', secret);
      const tokenResponse = await fetch(tokenUrl, { signal: AbortSignal.timeout(5000) });
      if (!tokenResponse.ok) throw new Error('WECHAT_HTTP_ERROR');
      const tokenBody = (await tokenResponse.json()) as Record<string, unknown>;
      if (typeof tokenBody.access_token !== 'string') throw new Error('WECHAT_TOKEN_ERROR');
      const phoneResponse = await fetch(
        `https://api.weixin.qq.com/wxa/business/getuserphonenumber?access_token=${encodeURIComponent(tokenBody.access_token)}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ code }),
          signal: AbortSignal.timeout(5000),
        },
      );
      if (!phoneResponse.ok) throw new Error('WECHAT_HTTP_ERROR');
      const body = (await phoneResponse.json()) as Record<string, unknown>;
      if (body.errcode === 40029 || body.errcode === 40163)
        throw new AppException(
          ErrorCode.WECHAT_PHONE_CODE_INVALID,
          '微信手机号凭证无效',
          HttpStatus.UNAUTHORIZED,
        );
      if (body.errcode !== 0) throw this.unavailable();
      const info = body.phone_info as Record<string, unknown> | undefined;
      if (
        !info ||
        typeof info.countryCode !== 'string' ||
        !/^\d{1,4}$/.test(info.countryCode) ||
        typeof info.purePhoneNumber !== 'string' ||
        !/^\d{6,20}$/.test(info.purePhoneNumber)
      )
        throw this.unavailable();
      return { countryCode: info.countryCode, purePhoneNumber: info.purePhoneNumber };
    } catch (error) {
      if (error instanceof AppException) throw error;
      throw this.unavailable();
    }
  }

  private unavailable(): AppException {
    return new AppException(
      ErrorCode.WECHAT_PHONE_UNAVAILABLE,
      '微信手机号服务暂不可用',
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }
}
