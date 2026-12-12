import { createHash } from 'node:crypto';
import { HttpStatus, Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import type { EnvironmentVariables } from '../../config/environment';

const script = `local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],ARGV[1]) end; return n`;
const digest = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 32);

@Injectable()
export class SigninScanRateService implements OnModuleDestroy {
  private readonly redis: Redis;
  private readonly prefix: string;

  constructor(config: ConfigService<EnvironmentVariables, true>) {
    this.prefix = `${config.get('QUEUE_PREFIX', { infer: true })}:signin-scan`;
    this.redis = new Redis({
      host: config.get('REDIS_HOST', { infer: true }),
      port: config.get('REDIS_PORT', { infer: true }),
      password: config.get('REDIS_PASSWORD', { infer: true }) || undefined,
      db: config.get('REDIS_DB', { infer: true }),
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      retryStrategy: (attempt) => (attempt <= 2 ? 100 * attempt : null),
    });
    this.redis.on('error', () => undefined);
  }

  async assertAllowed(userId: string, ip: string, deviceId: string | undefined) {
    const bucket = Math.floor(Date.now() / 60000);
    const dimensions: Array<[string, string, number]> = [
      ['user', userId, 12],
      ['ip', ip, 120],
    ];
    if (deviceId && /^[A-Za-z0-9_-]{8,80}$/.test(deviceId))
      dimensions.push(['device', deviceId, 12]);
    try {
      for (const [kind, value, limit] of dimensions) {
        const count = Number(
          await this.redis.eval(
            script,
            1,
            `${this.prefix}:${kind}:${digest(value)}:${bucket}`,
            '120',
          ),
        );
        if (count > limit)
          throw new AppException(
            ErrorCode.RATE_LIMITED,
            '扫码过于频繁',
            HttpStatus.TOO_MANY_REQUESTS,
          );
      }
    } catch (error) {
      if (error instanceof AppException) throw error;
      throw new AppException(
        ErrorCode.SERVICE_UNAVAILABLE,
        '扫码限流服务不可用',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
  }

  onModuleDestroy() {
    this.redis.disconnect();
  }
}
