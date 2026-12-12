import { MiddlewareConsumer, Module, RequestMethod, type NestModule } from '@nestjs/common';
import {
  RateLimitStorageModule,
  RedisThrottlerStorage,
  sessionTracker,
} from './common/http/redis-throttler.storage';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { ConfigService } from '@nestjs/config';
import { ApiExceptionFilter } from './common/http/api-exception.filter';
import { ApiResponseInterceptor } from './common/http/api-response.interceptor';
import { RequestIdMiddleware } from './common/http/request-id.middleware';
import { AppLoggingModule } from './common/logging/logging.module';
import { AppConfigModule } from './config/config.module';
import type { EnvironmentVariables } from './config/environment';
import { DatabaseModule } from './database/database.module';
import { HealthModule } from './health/health.module';
import { AuditModule } from './infrastructure/audit/audit.module';
import { OutboxModule } from './infrastructure/outbox/outbox.module';
import { QueueModule } from './infrastructure/queue/queue.module';
import { ActivityModule } from './modules/activity/activity.module';
import { AuthModule } from './modules/auth/auth.module';
import { CheckinModule } from './modules/checkin/checkin.module';
import { FileModule } from './modules/file/file.module';
import { GroupModule } from './modules/group/group.module';
import { HistoryModule } from './modules/history/history.module';
import { InviteModule } from './modules/invite/invite.module';
import { StatisticsModule } from './modules/statistics/statistics.module';
import { UserModule } from './modules/user/user.module';
import { PhoneBindingModule } from './modules/phone-binding/phone-binding.module';
import { TemplateModule } from './modules/template/template.module';
import { MakeupModule } from './modules/makeup/makeup.module';
import { ExportModule } from './modules/export/export.module';
import { BookModule } from './modules/book/book.module';
import { PlanModule } from './modules/plan/plan.module';
import { NotificationModule } from './modules/notification/notification.module';
import { HelpModule } from './modules/help/help.module';
import { PlatformModule } from './modules/platform/platform.module';

@Module({
  imports: [
    AppConfigModule,
    AppLoggingModule,
    RateLimitStorageModule,
    ThrottlerModule.forRootAsync({
      imports: [RateLimitStorageModule],
      inject: [RedisThrottlerStorage, ConfigService],
      useFactory: (
        storage: RedisThrottlerStorage,
        config: ConfigService<EnvironmentVariables, true>,
      ) => ({
        storage,
        throttlers: [
          {
            name: 'default',
            ttl: 60_000,
            limit: config.get('HTTP_IP_RATE_LIMIT_PER_MINUTE', { infer: true }),
          },
          { name: 'session', ttl: 60_000, limit: 120, getTracker: sessionTracker },
        ],
      }),
    }),
    DatabaseModule,
    QueueModule,
    HealthModule,
    AuditModule,
    OutboxModule,
    AuthModule,
    UserModule,
    PhoneBindingModule,
    GroupModule,
    ActivityModule,
    CheckinModule,
    MakeupModule,
    FileModule,
    HistoryModule,
    StatisticsModule,
    InviteModule,
    TemplateModule,
    ExportModule,
    BookModule,
    PlanModule,
    NotificationModule,
    HelpModule,
    PlatformModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_FILTER, useClass: ApiExceptionFilter },
    { provide: APP_INTERCEPTOR, useClass: ApiResponseInterceptor },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestIdMiddleware).forRoutes({ path: '{*splat}', method: RequestMethod.ALL });
  }
}
