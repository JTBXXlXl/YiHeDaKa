import { Module } from '@nestjs/common';
import { AuditModule } from '../../infrastructure/audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { FileModule } from '../file/file.module';
import { DailyFactService } from './daily-fact.service';
import {
  ActivityProgressController,
  StatisticsQueryController,
} from './statistics-query.controller';
import { StatisticsQueryService } from './statistics-query.service';
import {
  ActivitySummaryController,
  GroupSummaryController,
  SummaryPresetController,
} from './summary.controller';
import { SummaryService } from './summary.service';
import { PersonalReadingController } from './personal-reading.controller';
import { PersonalReadingService } from './personal-reading.service';
import { GlobalLeaderboardController } from './global-leaderboard.controller';
import { GlobalLeaderboardService } from './global-leaderboard.service';
import { CompletionFactService } from './completion-fact.service';
import { CompletionService } from './completion.service';
import {
  TaskCompletionController,
  PlanCompletionController,
  GroupCompletionController,
} from './completion.controller';
import { GroupCompletionStatisticsController } from './group-completion-statistics.controller';
import { GroupCompletionStatisticsService } from './group-completion-statistics.service';

@Module({
  imports: [AuthModule, AuditModule, FileModule],
  controllers: [
    StatisticsQueryController,
    ActivityProgressController,
    ActivitySummaryController,
    GroupSummaryController,
    SummaryPresetController,
    PersonalReadingController,
    GlobalLeaderboardController,
    TaskCompletionController,
    PlanCompletionController,
    GroupCompletionController,
    GroupCompletionStatisticsController,
  ],
  providers: [
    DailyFactService,
    StatisticsQueryService,
    SummaryService,
    PersonalReadingService,
    GlobalLeaderboardService,
    CompletionFactService,
    CompletionService,
    GroupCompletionStatisticsService,
  ],
  exports: [DailyFactService, SummaryService, GroupCompletionStatisticsService],
})
export class StatisticsModule {}
