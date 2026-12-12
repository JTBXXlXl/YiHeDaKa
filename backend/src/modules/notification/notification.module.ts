import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AuditModule } from '../../infrastructure/audit/audit.module';
import {
  ActivityReminderController,
  MyReminderController,
  NotificationController,
} from './notification.controller';
import { NotificationService } from './notification.service';
import { NudgeController } from './nudge.controller';
import { NudgeService } from './nudge.service';
import { NotificationGateway } from './notification.gateway';
import { InboxController } from './inbox.controller';
import { InboxService } from './inbox.service';
import { FileModule } from '../file/file.module';

@Module({
  imports: [AuthModule, AuditModule, FileModule],
  controllers: [
    ActivityReminderController,
    NotificationController,
    MyReminderController,
    NudgeController,
    InboxController,
  ],
  providers: [NotificationService, NudgeService, NotificationGateway, InboxService],
  exports: [NotificationService, InboxService],
})
export class NotificationModule {}
