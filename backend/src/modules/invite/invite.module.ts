import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AuditModule } from '../../infrastructure/audit/audit.module';
import { OutboxModule } from '../../infrastructure/outbox/outbox.module';
import { ActivityModule } from '../activity/activity.module';
import { GroupActivityAccessModule } from '../group/group-activity-access.service';
import { InviteController } from './invite.controller';
import { InviteService } from './invite.service';
import { InviteCarrierController } from './invite-carrier.controller';
import { InviteCarrierService } from './invite-carrier.service';
import { InviteAnalyticsController } from './invite-analytics.controller';
import { InviteAnalyticsService } from './invite-analytics.service';
import { INVITE_CARRIER_STORE, RedisInviteCarrierStore } from './invite-carrier.store';
import { WECHAT_SHARE_GATEWAY, WechatShareHttpGateway } from './wechat-share.gateway';

@Module({
  imports: [AuthModule, AuditModule, OutboxModule, ActivityModule, GroupActivityAccessModule],
  controllers: [InviteController, InviteCarrierController, InviteAnalyticsController],
  providers: [
    InviteService,
    InviteAnalyticsService,
    InviteCarrierService,
    { provide: INVITE_CARRIER_STORE, useClass: RedisInviteCarrierStore },
    { provide: WECHAT_SHARE_GATEWAY, useClass: WechatShareHttpGateway },
  ],
  exports: [InviteService, WECHAT_SHARE_GATEWAY],
})
export class InviteModule {}
