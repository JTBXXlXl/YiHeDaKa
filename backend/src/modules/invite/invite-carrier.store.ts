import { HttpStatus, Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import type { EnvironmentVariables } from '../../config/environment';

export const INVITE_CARRIER_STORE = 'INVITE_CARRIER_STORE';
export interface InviteCarrierStore {
  getLink(inviteId: string): Promise<string | null>;
  setLink(inviteId: string, link: string, ttlSeconds: number): Promise<void>;
  putImage(
    assetId: string,
    ownerId: string,
    inviteId: string,
    image: Buffer,
    ttlSeconds: number,
  ): Promise<void>;
  getImage(assetId: string): Promise<{ ownerId: string; inviteId: string; image: Buffer } | null>;
}

const unavailable = () =>
  new AppException(
    ErrorCode.SERVICE_UNAVAILABLE,
    '临时素材存储不可用',
    HttpStatus.SERVICE_UNAVAILABLE,
  );

@Injectable()
export class RedisInviteCarrierStore implements InviteCarrierStore, OnModuleDestroy {
  private readonly redis: Redis;
  private readonly prefix: string;

  constructor(config: ConfigService<EnvironmentVariables, true>) {
    this.prefix = `${config.get('QUEUE_PREFIX', { infer: true })}:invite-carrier`;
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

  async getLink(inviteId: string) {
    try {
      return await this.redis.get(this.key('link', inviteId));
    } catch {
      throw unavailable();
    }
  }

  async setLink(inviteId: string, link: string, ttlSeconds: number) {
    try {
      await this.redis.set(this.key('link', inviteId), link, 'EX', ttlSeconds);
    } catch {
      throw unavailable();
    }
  }

  async putImage(
    assetId: string,
    ownerId: string,
    inviteId: string,
    image: Buffer,
    ttlSeconds: number,
  ) {
    try {
      await this.redis.set(
        this.key('image', assetId),
        JSON.stringify({ ownerId, inviteId, image: image.toString('base64') }),
        'EX',
        ttlSeconds,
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
      const data = JSON.parse(raw) as { ownerId: string; inviteId: string; image: string };
      if (
        !/^[0-9a-f-]{36}$/.test(data.ownerId) ||
        !/^[0-9a-f-]{36}$/.test(data.inviteId) ||
        typeof data.image !== 'string'
      )
        return null;
      return {
        ownerId: data.ownerId,
        inviteId: data.inviteId,
        image: Buffer.from(data.image, 'base64'),
      };
    } catch {
      return null;
    }
  }

  onModuleDestroy() {
    this.redis.disconnect();
  }
}
