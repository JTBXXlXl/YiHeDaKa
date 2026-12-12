import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, PrismaClient } from '@prisma/client';
import type { EnvironmentVariables } from '../config/environment';

interface QueryEventEmitter {
  $on(event: 'query', callback: (event: Prisma.QueryEvent) => void): void;
}

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  constructor(config: ConfigService<EnvironmentVariables, true>) {
    super({ errorFormat: 'minimal', log: [{ emit: 'event', level: 'query' }] });
    const threshold = config.get('SLOW_QUERY_THRESHOLD_MS', { infer: true });

    (this as unknown as QueryEventEmitter).$on('query', (event) => {
      if (event.duration >= threshold) {
        this.logger.warn({
          event: 'slow_database_query',
          durationMs: event.duration,
          target: event.target,
        });
      }
    });
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }

  async isHealthy(): Promise<boolean> {
    await this.$queryRaw`SELECT 1`;
    return true;
  }
}
