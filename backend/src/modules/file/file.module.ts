import { Module } from '@nestjs/common';
import { FileReviewService } from './file-review.service';
import { AuthModule } from '../auth/auth.module';
import { AuditModule } from '../../infrastructure/audit/audit.module';
import { OutboxModule } from '../../infrastructure/outbox/outbox.module';
import { UploadController } from './upload.controller';
import { UploadPolicy } from './upload.policy';
import { UploadService } from './upload.service';
import { StorageGateway } from './storage.gateway';
import { FileController, LocalFileController } from './file.controller';
import { FileService } from './file.service';
import { FileCleanupService } from './file-cleanup.service';
import { StaffFileComplianceController } from './staff-file-compliance.controller';
import { PlatformModule } from '../platform/platform.module';
import { VideoMetadataProbe } from './video-metadata.probe';
import { AudioMetadataProbe } from './audio-metadata.probe';
import { AvatarUrlPresenter } from './avatar-url.presenter';
import { OssReadinessService } from './oss-readiness.service';
import { ContentSafetyModule } from '../content-safety/content-safety.module';
import { WechatMediaReviewService } from './wechat-media-review.service';
import { WechatMediaCallbackController } from './wechat-media-callback.controller';

@Module({
  imports: [AuthModule, AuditModule, OutboxModule, PlatformModule, ContentSafetyModule],
  controllers: [
    UploadController,
    FileController,
    LocalFileController,
    StaffFileComplianceController,
    WechatMediaCallbackController,
  ],
  providers: [
    OssReadinessService,
    FileReviewService,
    WechatMediaReviewService,
    UploadService,
    UploadPolicy,
    StorageGateway,
    VideoMetadataProbe,
    AudioMetadataProbe,
    FileService,
    FileCleanupService,
    AvatarUrlPresenter,
  ],
  exports: [UploadService, StorageGateway, FileService, AvatarUrlPresenter],
})
export class FileModule {}
