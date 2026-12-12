import { Module } from '@nestjs/common';
import { FileReviewMonitor } from './file-review-monitor';
import { AuditModule } from '../../infrastructure/audit/audit.module';
import { OutboxModule } from '../../infrastructure/outbox/outbox.module';
import { FileCleanupService } from './file-cleanup.service';
import { FileCleanupWorker } from './file-cleanup.worker';
import { StorageGateway } from './storage.gateway';
import { VideoProcessingService } from './video-processing.service';
import { ContentSafetyModule } from '../content-safety/content-safety.module';
import { WechatMediaReviewService } from './wechat-media-review.service';

@Module({
  imports: [AuditModule, OutboxModule, ContentSafetyModule],
  providers: [
    FileCleanupService,
    FileCleanupWorker,
    VideoProcessingService,
    StorageGateway,
    FileReviewMonitor,
    WechatMediaReviewService,
  ],
})
export class FileCleanupWorkerModule {}
