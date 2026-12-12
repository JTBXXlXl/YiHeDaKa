import { CanActivate, ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import type { RequestWithId } from '../../common/http/request-id.middleware';
import { AuthService } from './auth.service';
import { RedisThrottlerStorage } from '../../common/http/redis-throttler.storage';

export function accessTokenFromHeader(authorization: string | undefined): string {
  const match = /^Bearer ([A-Za-z0-9._-]+)$/.exec(authorization ?? '');
  if (!match)
    throw new AppException(ErrorCode.SESSION_INVALID, '登录会话无效', HttpStatus.UNAUTHORIZED);
  return match[1];
}

@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    private readonly auth: AuthService,
    private readonly rateStorage: RedisThrottlerStorage,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<RequestWithId>();
    const invalidKey = `invalid-auth:${request.ip ?? ''}`;
    if (await this.rateStorage.isBlocked(invalidKey, 'invalid-auth'))
      throw new AppException(ErrorCode.RATE_LIMITED, '请求过于频繁', HttpStatus.TOO_MANY_REQUESTS);
    try {
      request.authUser = await this.auth.currentUser(
        accessTokenFromHeader(request.header('authorization')),
      );
    } catch (error) {
      if (error instanceof AppException && error.code === ErrorCode.SESSION_INVALID)
        await this.rateStorage.increment(invalidKey, 60_000, 120, 60_000, 'invalid-auth');
      throw error;
    }
    return true;
  }
}

@Injectable()
export class OptionalAccessGuard extends AccessGuard {
  override async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<RequestWithId>();
    if (!request.header('authorization')) return true;
    return super.canActivate(context);
  }
}
