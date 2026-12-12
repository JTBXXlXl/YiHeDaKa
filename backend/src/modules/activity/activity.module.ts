import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AuditModule } from '../../infrastructure/audit/audit.module';
import { OutboxModule } from '../../infrastructure/outbox/outbox.module';
import { GroupActivityAccessModule } from '../group/group-activity-access.service';
import { ActivityController } from './activity.controller';
import { ActivityService } from './activity.service';
import { ActivityRulePolicy } from './activity-rule.policy';
import { ActivityGroupLifecycleService } from './activity-group-lifecycle.service';
import { ContentSafetyModule } from '../content-safety/content-safety.module';

@Module({
  imports: [AuthModule, AuditModule, OutboxModule, GroupActivityAccessModule, ContentSafetyModule],
  controllers: [ActivityController],
  providers: [ActivityService, ActivityRulePolicy, ActivityGroupLifecycleService],
  exports: [ActivityService, ActivityGroupLifecycleService],
})
export class ActivityModule {}
