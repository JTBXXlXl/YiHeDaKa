import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CheckinModule } from '../checkin/checkin.module';
import { AuditModule } from '../../infrastructure/audit/audit.module';
import { OutboxModule } from '../../infrastructure/outbox/outbox.module';
import { ContentSafetyModule } from '../content-safety/content-safety.module';
import { MakeupService } from './makeup.service';
import {
  MakeupActivityController,
  MakeupMeController,
  MakeupRequestController,
} from './makeup.controller';

@Module({
  imports: [AuthModule, CheckinModule, AuditModule, OutboxModule, ContentSafetyModule],
  controllers: [MakeupActivityController, MakeupMeController, MakeupRequestController],
  providers: [MakeupService],
})
export class MakeupModule {}
