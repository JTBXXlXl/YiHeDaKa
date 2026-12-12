import { Global, Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { ConfigService } from '@nestjs/config';
import type { EnvironmentVariables } from '../../config/environment';
import { DOMAIN_EVENTS_QUEUE, EXPORT_QUEUE, NOTIFICATION_QUEUE, STATISTICS_CALIBRATION_QUEUE } from './queue.constants';

@Global()
@Module({
  imports: [
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<EnvironmentVariables, true>) => ({
        prefix: config.get('QUEUE_PREFIX', { infer: true }),
        connection: {
          host: config.get('REDIS_HOST', { infer: true }),
          port: config.get('REDIS_PORT', { infer: true }),
          password: config.get('REDIS_PASSWORD', { infer: true }) || undefined,
          db: config.get('REDIS_DB', { infer: true }),
          maxRetriesPerRequest: null,
        },
      }),
    }),
    BullModule.registerQueue({ name: DOMAIN_EVENTS_QUEUE }),
    BullModule.registerQueue({ name: STATISTICS_CALIBRATION_QUEUE }),
    BullModule.registerQueue({ name: EXPORT_QUEUE }),
    BullModule.registerQueue({ name: NOTIFICATION_QUEUE }),
  ],
  exports: [BullModule],
})
export class QueueModule {}
