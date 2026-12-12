import { Module } from '@nestjs/common';
import { AuditModule } from '../../infrastructure/audit/audit.module';
import { AvatarUrlPresenter } from '../file/avatar-url.presenter';
import { StorageGateway } from '../file/storage.gateway';
import { NotificationGateway } from './notification.gateway';
import { NudgeService } from './nudge.service';
import { NotificationScheduler, NotificationWorker } from './notification.worker';

@Module({
  imports: [AuditModule],
  providers: [
    StorageGateway,
    AvatarUrlPresenter,
    NotificationGateway,
    NudgeService,
    NotificationScheduler,
    NotificationWorker,
  ],
})
export class NotificationWorkerModule {}
