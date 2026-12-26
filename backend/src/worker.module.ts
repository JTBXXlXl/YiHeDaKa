import { Module } from '@nestjs/common';
import { AppLoggingModule } from './common/logging/logging.module';
import { AppConfigModule } from './config/config.module';
import { DatabaseModule } from './database/database.module';
import { OutboxWorkerModule } from './infrastructure/outbox/outbox.module';
import { QueueModule } from './infrastructure/queue/queue.module';
import { FileCleanupWorkerModule } from './modules/file/file-cleanup.module';
import { StatisticsCalibrationWorkerModule } from './modules/statistics/calibration.module';
import { ExportWorkerModule } from './modules/export/export-worker.module';
import { NotificationWorkerModule } from './modules/notification/notification-worker.module';
import { ActivityExpiryWorkerModule } from './modules/activity/activity-expiry.worker';

@Module({
  imports: [
    AppConfigModule,
    AppLoggingModule,
    DatabaseModule,
    QueueModule,
    OutboxWorkerModule,
    FileCleanupWorkerModule,
    StatisticsCalibrationWorkerModule,
    ExportWorkerModule,
    NotificationWorkerModule,
    ActivityExpiryWorkerModule,
  ],
})
export class WorkerModule {}
