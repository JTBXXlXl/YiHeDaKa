import { Module } from '@nestjs/common';
import { AuditModule } from '../../infrastructure/audit/audit.module';
import { OutboxModule } from '../../infrastructure/outbox/outbox.module';
import { AccessGuard } from './access.guard';
import { AccountDeletionController } from './account-deletion.controller';
import { AccountDeletionService } from './account-deletion.service';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { WechatIdentityService } from './wechat-identity.service';
import { RateLimitStorageModule } from '../../common/http/redis-throttler.storage';

@Module({
  imports: [AuditModule, OutboxModule, RateLimitStorageModule],
  controllers: [AuthController, AccountDeletionController],
  providers: [AuthService, WechatIdentityService, AccessGuard, AccountDeletionService],
  exports: [AuthService, AccessGuard, AccountDeletionService],
})
export class AuthModule {}
