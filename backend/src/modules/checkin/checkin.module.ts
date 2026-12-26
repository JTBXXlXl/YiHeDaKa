import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { FileModule } from '../file/file.module';
import { AuditModule } from '../../infrastructure/audit/audit.module';
import { OutboxModule } from '../../infrastructure/outbox/outbox.module';
import { InviteModule } from '../invite/invite.module';
import { CheckinController } from './checkin.controller';
import { CheckinService } from './checkin.service';
import { CheckinLifecycleService } from './checkin-lifecycle.service';
import { CheckinHistoryController } from './checkin-history.controller';
import { CheckinHistoryService } from './checkin-history.service';
import { CheckinFeedController } from './checkin-feed.controller';
import { CheckinFeedService } from './checkin-feed.service';
import { CheckinInteractionController } from './checkin-interaction.controller';
import { CheckinInteractionService } from './checkin-interaction.service';
import { ContentReportController } from './content-report.controller';
import { StaffContentReportController } from './staff-content-report.controller';
import { ContentReportService } from './content-report.service';
import { StatisticsModule } from '../statistics/statistics.module';
import { NotificationModule } from '../notification/notification.module';
import { ContentSafetyModule } from '../content-safety/content-safety.module';

@Module({
  imports: [
    AuthModule,
    FileModule,
    AuditModule,
    OutboxModule,
    StatisticsModule,
    InviteModule,
    NotificationModule,
    ContentSafetyModule,
  ],
  controllers: [
    CheckinController,
    CheckinHistoryController,
    CheckinFeedController,
    CheckinInteractionController,
    ContentReportController,
    StaffContentReportController,
  ],
  providers: [
    CheckinService,
    CheckinLifecycleService,
    CheckinHistoryService,
    CheckinFeedService,
    CheckinInteractionService,
    ContentReportService,
  ],
  exports: [CheckinService, CheckinFeedService],
})
export class CheckinModule {}
