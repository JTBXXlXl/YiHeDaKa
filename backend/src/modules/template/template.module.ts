import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ActivityModule } from '../activity/activity.module';
import { AuditModule } from '../../infrastructure/audit/audit.module';
import { OutboxModule } from '../../infrastructure/outbox/outbox.module';
import { ActivityRulePolicy } from '../activity/activity-rule.policy';
import { TemplateController } from './template.controller';
import { TemplateService } from './template.service';
import { ContentSafetyModule } from '../content-safety/content-safety.module';

@Module({
  imports: [AuthModule, ActivityModule, AuditModule, OutboxModule, ContentSafetyModule],
  controllers: [TemplateController],
  providers: [TemplateService, ActivityRulePolicy],
})
export class TemplateModule {}
