import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import type { EnvironmentVariables } from '../../config/environment';

export interface SigninProgressSignal {
  eventId: string;
  sessionId: string;
}

@Injectable()
export class SigninProgressBus implements OnModuleDestroy {
  private readonly logger = new Logger(SigninProgressBus.name);
  private readonly publisher: Redis;
  private readonly subscriber: Redis;
  private readonly channel: string;

  constructor(config: ConfigService<EnvironmentVariables, true>) {
    const connection = {
      host: config.get('REDIS_HOST', { infer: true }),
      port: config.get('REDIS_PORT', { infer: true }),
      password: config.get('REDIS_PASSWORD', { infer: true }) || undefined,
      db: config.get('REDIS_DB', { infer: true }),
      lazyConnect: true,
    };
    this.channel = `${config.get('QUEUE_PREFIX', { infer: true })}:signin-progress`;
    this.publisher = new Redis({
      ...connection,
      maxRetriesPerRequest: 1,
      retryStrategy: (attempt) => (attempt <= 2 ? attempt * 100 : null),
    });
    this.subscriber = new Redis({
      ...connection,
      maxRetriesPerRequest: null,
      retryStrategy: (attempt) => Math.min(1000 * attempt, 10000),
    });
    this.publisher.on('error', () => undefined);
    this.subscriber.on('error', () => undefined);
  }

  async publish(signal: SigninProgressSignal): Promise<void> {
    await this.publisher.publish(this.channel, JSON.stringify(signal));
  }

  async subscribe(listener: (signal: SigninProgressSignal) => void): Promise<void> {
    this.subscriber.on('message', (channel, message) => {
      if (channel !== this.channel || message.length > 200) return;
      try {
        const signal = JSON.parse(message) as SigninProgressSignal;
        if (/^[0-9a-f-]{36}$/.test(signal.sessionId) && /^[0-9a-f-]{36}$/.test(signal.eventId))
          listener(signal);
      } catch {
        this.logger.warn({ event: 'signin_progress_signal_invalid' });
      }
    });
    await this.subscriber.subscribe(this.channel);
  }

  onModuleDestroy(): void {
    this.publisher.disconnect();
    this.subscriber.disconnect();
  }
}
