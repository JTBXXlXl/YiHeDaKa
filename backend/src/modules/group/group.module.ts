import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AuditModule } from '../../infrastructure/audit/audit.module';
import { OutboxModule } from '../../infrastructure/outbox/outbox.module';
import { GroupController } from './group.controller';
import { GroupDiscoverController } from './group-discover.controller';
import { GroupLeaderboardService } from './group-leaderboard.service';
import { GroupManagementController } from './group-management.controller';
import { GroupManagementService } from './group-management.service';
import { GroupMemberCheckinController } from './group-member-checkin.controller';
import { GroupMemberCheckinService } from './group-member-checkin.service';
import { GroupMemberAudioAccessController } from './group-member-audio-access.controller';
import { GroupMemberAudioAccessService } from './group-member-audio-access.service';
import { GroupService } from './group.service';
import { GroupMemberCategoryController } from './group-member-category.controller';
import { GroupMemberCategoryService } from './group-member-category.service';
import { GroupMemberCapabilityController } from './group-member-capability.controller';
import { GroupMemberCapabilityService } from './group-member-capability.service';
import { CompletionLeaderboardController } from './completion-leaderboard.controller';
import { CompletionLeaderboardService } from './completion-leaderboard.service';
import { ActivityModule } from '../activity/activity.module';
import { CheckinModule } from '../checkin/checkin.module';
import { FileModule } from '../file/file.module';
import { ContentSafetyModule } from '../content-safety/content-safety.module';

@Module({
  imports: [AuthModule, AuditModule, OutboxModule, ActivityModule, CheckinModule, FileModule, ContentSafetyModule],
  controllers: [
    GroupDiscoverController,
    GroupController,
    GroupManagementController,
    GroupMemberCategoryController,
    GroupMemberCapabilityController,
    CompletionLeaderboardController,
    GroupMemberCheckinController,
    GroupMemberAudioAccessController,
  ],
  providers: [
    GroupService,
    GroupManagementService,
    GroupMemberCategoryService,
    GroupMemberCapabilityService,
    CompletionLeaderboardService,
    GroupLeaderboardService,
    GroupMemberCheckinService,
    GroupMemberAudioAccessService,
  ],
  exports: [
    GroupService,
    GroupManagementService,
    GroupLeaderboardService,
    GroupMemberCheckinService,
  ],
})
export class GroupModule {}
