import { createHmac, timingSafeEqual } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import type { EnvironmentVariables } from '../../config/environment';

export interface SigninTokenClaims {
  v: 1;
  sid: string;
  aid: string;
  iat: number;
  exp: number;
  round: number;
  jti: string;
}

const invalid = () =>
  new AppException(ErrorCode.SIGNIN_TOKEN_INVALID, '签到码无效', HttpStatus.BAD_REQUEST);
const expired = () =>
  new AppException(ErrorCode.SIGNIN_TOKEN_EXPIRED, '签到码已过期', HttpStatus.CONFLICT);

@Injectable()
export class SigninTokenService {
  private readonly secret: string;

  constructor(config: ConfigService<EnvironmentVariables, true>) {
    this.secret = config.get('SIGNIN_QR_SECRET', { infer: true });
  }

  private assertConfigured() {
    if (this.secret.length < 32)
      throw new AppException(
        ErrorCode.SERVICE_UNAVAILABLE,
        '签到码服务未配置',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
  }

  private mac(value: string) {
    return createHmac('sha256', this.secret).update(value).digest('base64url');
  }

  issue(
    sessionId: string,
    activityId: string,
    endsAt: Date,
    now = new Date(),
    rotationSeconds = 45,
    tokenTtlSeconds = 45,
  ) {
    this.assertConfigured();
    const seconds = Math.floor(now.getTime() / 1000);
    const round = Math.floor(seconds / rotationSeconds);
    const iat = round * rotationSeconds;
    const exp = Math.min(
      iat + rotationSeconds,
      seconds + tokenTtlSeconds,
      Math.floor(endsAt.getTime() / 1000),
    );
    if (exp <= seconds) throw expired();
    const jti = this.mac(`jti:v1:${sessionId}:${round}`);
    const claims: SigninTokenClaims = {
      v: 1,
      sid: sessionId,
      aid: activityId,
      iat,
      exp,
      round,
      jti,
    };
    const data = Buffer.from(JSON.stringify(claims)).toString('base64url');
    return { token: `${data}.${this.mac(data)}`, expiresAt: new Date(exp * 1000), rotationSeconds };
  }

  verify(token: string, now = new Date()): SigninTokenClaims {
    this.assertConfigured();
    if (!/^[A-Za-z0-9_-]{1,800}\.[A-Za-z0-9_-]{43}$/.test(token)) throw invalid();
    const [data, signature] = token.split('.');
    const expected = Buffer.from(this.mac(data), 'base64url');
    const provided = Buffer.from(signature, 'base64url');
    if (
      provided.toString('base64url') !== signature ||
      provided.length !== expected.length ||
      !timingSafeEqual(provided, expected)
    )
      throw invalid();
    let claims: unknown;
    try {
      claims = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
    } catch {
      throw invalid();
    }
    if (!claims || typeof claims !== 'object') throw invalid();
    const value = claims as Record<string, unknown>;
    if (
      value.v !== 1 ||
      typeof value.sid !== 'string' ||
      typeof value.aid !== 'string' ||
      typeof value.jti !== 'string' ||
      !/^[0-9a-f-]{36}$/.test(value.sid) ||
      !/^[0-9a-f-]{36}$/.test(value.aid) ||
      !/^[A-Za-z0-9_-]{43}$/.test(value.jti) ||
      !Number.isSafeInteger(value.iat) ||
      !Number.isSafeInteger(value.exp) ||
      !Number.isSafeInteger(value.round)
    )
      throw invalid();
    const seconds = Math.floor(now.getTime() / 1000);
    if (seconds < Number(value.iat) || seconds >= Number(value.exp)) throw expired();
    if (this.mac(`jti:v1:${value.sid}:${Number(value.round)}`) !== value.jti) throw invalid();
    return value as unknown as SigninTokenClaims;
  }
}
