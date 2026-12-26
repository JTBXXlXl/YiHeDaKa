import { Global, Injectable, Module, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { ThrottlerStorage } from '@nestjs/throttler';
import type Redis from 'ioredis';
import { createHash } from 'node:crypto';
import { AppException } from '../errors/app.exception';
import { ErrorCode } from '../errors/error-codes';
import type { EnvironmentVariables } from '../../config/environment';
import { TimeoutSafeRedis } from './timeout-safe-redis';

// Atomic across API instances. Counter and block key share a Redis Cluster hash tag.
export const RATE_SCRIPT = `
local blocked=redis.call('PTTL',KEYS[2])
if blocked>0 then return {tonumber(redis.call('GET',KEYS[1]) or '0'),redis.call('PTTL',KEYS[1]),blocked} end
local n=redis.call('INCR',KEYS[1])
if n==1 then redis.call('PEXPIRE',KEYS[1],ARGV[1]) end
local remaining=redis.call('PTTL',KEYS[1])
if n>tonumber(ARGV[2]) then
  redis.call('SET',KEYS[2],'1','PX',ARGV[3]); blocked=tonumber(ARGV[3])
else blocked=0 end
return {n,remaining,blocked}`;

@Injectable()
export class RedisThrottlerStorage implements ThrottlerStorage, OnModuleDestroy {
  private readonly redis: Redis;
  private readonly prefix: string;
  constructor(config: ConfigService<EnvironmentVariables, true>) {
    this.prefix = `${config.get('QUEUE_PREFIX', { infer: true })}:http-rate`;
    this.redis = new TimeoutSafeRedis({
      host: config.get('REDIS_HOST', { infer: true }),
      port: config.get('REDIS_PORT', { infer: true }),
      password: config.get('REDIS_PASSWORD', { infer: true }) || undefined,
      db: config.get('REDIS_DB', { infer: true }),
      lazyConnect: false,
      enableOfflineQueue: true,
      maxRetriesPerRequest: 1,
      connectTimeout: 2000,
      commandTimeout: 2000,
      // Keep background recovery alive; per-request retries and command timeout
      // remain bounded, so an outage fails closed without requiring an API restart.
      retryStrategy: (attempt) => Math.min(100 * attempt, 2000),
    });
    this.redis.on('error', () => undefined);
  }
  private baseKey(key: string, name: string): string {
    const digest = createHash('sha256').update(`${name}:${key}`).digest('hex');
    return `${this.prefix}:{${digest}}`;
  }
  async isBlocked(key: string, name: string): Promise<boolean> {
    try {
      return (await this.redis.pttl(`${this.baseKey(key, name)}:block`)) > 0;
    } catch {
      throw new AppException(
        ErrorCode.SERVICE_UNAVAILABLE,
        '请求保护服务暂不可用，请稍后重试',
        503,
      );
    }
  }
  async increment(key: string, ttl: number, limit: number, blockDuration: number, name: string) {
    try {
      const base = this.baseKey(key, name);
      const [totalHits, time, blocked] = (await this.redis.eval(
        RATE_SCRIPT,
        2,
        `${base}:hits`,
        `${base}:block`,
        ttl,
        limit,
        Math.max(1, blockDuration || ttl),
      )) as number[];
      return {
        totalHits,
        timeToExpire: Math.max(0, Math.ceil(time / 1000)),
        isBlocked: blocked > 0,
        timeToBlockExpire: Math.max(0, Math.ceil(blocked / 1000)),
      };
    } catch {
      throw new AppException(
        ErrorCode.SERVICE_UNAVAILABLE,
        '请求保护服务暂不可用，请稍后重试',
        503,
      );
    }
  }
  onModuleDestroy() {
    this.redis.disconnect();
  }
}

/** Complement IP limits with a stable session ID; raw tokens never become Redis keys. */
export function sessionTracker(req: Record<string, unknown>): string {
  const headers = req.headers as Record<string, string | undefined> | undefined;
  const body = req.body as { refreshToken?: unknown } | undefined;
  const token =
    typeof body?.refreshToken === 'string'
      ? body.refreshToken
      : (headers?.authorization?.replace(/^Bearer /, '') ?? '');
  const match = /^([0-9a-f-]{36})\.[A-Za-z0-9_-]{43}$/.exec(token);
  return match ? `session:${match[1]}` : `ip:${typeof req.ip === 'string' ? req.ip : ''}`;
}

@Global()
@Module({ providers: [RedisThrottlerStorage], exports: [RedisThrottlerStorage] })
export class RateLimitStorageModule {}
