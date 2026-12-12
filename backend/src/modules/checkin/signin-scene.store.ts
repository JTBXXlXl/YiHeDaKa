import { HttpStatus, Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import type { EnvironmentVariables } from '../../config/environment';

const unavailable = () =>
  new AppException(
    ErrorCode.SERVICE_UNAVAILABLE,
    '签到码临时存储不可用',
    HttpStatus.SERVICE_UNAVAILABLE,
  );

@Injectable()
export class SigninSceneStore implements OnModuleDestroy {
  private readonly redis: Redis;
  private readonly prefix: string;

  constructor(config: ConfigService<EnvironmentVariables, true>) {
    this.prefix = `${config.get('QUEUE_PREFIX', { infer: true })}:signin-scene`;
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

  private key(kind: string, id: string) {
    return `${this.prefix}:${kind}:${id}`;
  }

  async bindToken(scene: string, token: string, ttlSeconds: number) {
    try {
      await this.redis.set(this.key('token', scene), token, 'EX', Math.max(1, ttlSeconds));
    } catch {
      throw unavailable();
    }
  }

  async getToken(scene: string) {
    try {
      return await this.redis.get(this.key('token', scene));
    } catch {
      throw unavailable();
    }
  }

  async putImage(assetId: string, ownerId: string, image: Buffer, ttlSeconds: number) {
    try {
      await this.redis.set(
        this.key('image', assetId),
        JSON.stringify({ ownerId, image: image.toString('base64') }),
        'EX',
        Math.max(1, ttlSeconds),
      );
    } catch {
      throw unavailable();
    }
  }

  async getImage(assetId: string) {
    let raw: string | null;
    try {
      raw = await this.redis.get(this.key('image', assetId));
    } catch {
      throw unavailable();
    }
    if (!raw) return null;
    try {
      const data = JSON.parse(raw) as { ownerId: string; image: string };
      if (!/^[0-9a-f-]{36}$/.test(data.ownerId) || typeof data.image !== 'string') return null;
      return { ownerId: data.ownerId, image: Buffer.from(data.image, 'base64') };
    } catch {
      return null;
    }
  }

  onModuleDestroy() {
    this.redis.disconnect();
  }
}
