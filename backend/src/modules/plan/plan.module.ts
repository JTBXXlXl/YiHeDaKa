import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AuditModule } from '../../infrastructure/audit/audit.module';
import { OutboxModule } from '../../infrastructure/outbox/outbox.module';
import { GroupPlanController, PlanController } from './plan.controller';
import { PlanService } from './plan.service';
import { ContentSafetyModule } from '../content-safety/content-safety.module';

@Module({
  imports: [AuthModule, AuditModule, OutboxModule, ContentSafetyModule],
  controllers: [GroupPlanController, PlanController],
  providers: [PlanService],
  exports: [PlanService],
})
export class PlanModule {}
