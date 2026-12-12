import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AuditModule } from '../../infrastructure/audit/audit.module';
import { ContentSafetyModule } from '../content-safety/content-safety.module';
import { PlatformModule } from '../platform/platform.module';
import { HelpController, OnboardingGuideController } from './help.controller';
import { HelpService } from './help.service';

@Module({
  imports: [AuthModule, AuditModule, PlatformModule, ContentSafetyModule],
  controllers: [HelpController, OnboardingGuideController],
  providers: [HelpService],
})
export class HelpModule {}
