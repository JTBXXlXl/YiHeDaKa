import { Module } from '@nestjs/common';
import { AuditModule } from '../../infrastructure/audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { PlatformModule } from '../platform/platform.module';
import { ContentSafetyModule } from '../content-safety/content-safety.module';
import { FeedbackController } from './feedback.controller';
import { FeedbackService } from './feedback.service';
import { StaffFeedbackController } from './staff-feedback.controller';
import { StaffFeedbackService } from './staff-feedback.service';

@Module({
  imports: [AuthModule, AuditModule, PlatformModule, ContentSafetyModule],
  controllers: [FeedbackController, StaffFeedbackController],
  providers: [FeedbackService, StaffFeedbackService],
  exports: [FeedbackService, StaffFeedbackService],
})
export class FeedbackModule {}
