import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PlatformModule } from '../platform/platform.module';
import { ContentSafetyService } from './content-safety.service';
import { StaffContentSafetyProbeController } from './staff-content-safety-probe.controller';
import { ContentSafetyDraftService } from './content-safety-draft.service';
import { ContentSafetyDraftController } from './content-safety-draft.controller';

@Module({
  imports: [AuthModule, PlatformModule],
  controllers: [StaffContentSafetyProbeController, ContentSafetyDraftController],
  providers: [ContentSafetyService, ContentSafetyDraftService],
  exports: [ContentSafetyService, ContentSafetyDraftService],
})
export class ContentSafetyModule {}
