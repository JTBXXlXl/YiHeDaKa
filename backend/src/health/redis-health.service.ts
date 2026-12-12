import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import type { EnvironmentVariables } from '../config/environment';

@Injectable()
export class RedisHealthService implements OnModuleDestroy {
  private readonly logger = new Logger(RedisHealthService.name);
  private readonly redis: Redis;
  private lastErrorLoggedAt = 0;

  constructor(config: ConfigService<EnvironmentVariables, true>) {
    this.redis = new Redis({
      host: config.get('REDIS_HOST', { infer: true }),
      port: config.get('REDIS_PORT', { infer: true }),
      password: config.get('REDIS_PASSWORD', { infer: true }) || undefined,
      db: config.get('REDIS_DB', { infer: true }),
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      connectTimeout: 2000,
    });
    this.redis.on('error', (error: Error) => {
      const now = Date.now();
      if (now - this.lastErrorLoggedAt >= 30_000) {
        this.lastErrorLoggedAt = now;
        this.logger.warn({ event: 'redis_health_connection_error', errorCode: error.name });
      }
    });
  }

  async ping(): Promise<boolean> {
    if (this.redis.status === 'wait') await this.redis.connect();
    return (await this.redis.ping()) === 'PONG';
  }

  onModuleDestroy(): void {
    if (this.redis.status !== 'end') this.redis.disconnect();
  }
}
