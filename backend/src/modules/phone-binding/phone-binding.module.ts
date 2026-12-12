import { Module } from '@nestjs/common';
import { AuditModule } from '../../infrastructure/audit/audit.module';
import { OutboxModule } from '../../infrastructure/outbox/outbox.module';
import { AuthModule } from '../auth/auth.module';
import { GroupModule } from '../group/group.module';
import { PhoneBindingController } from './phone-binding.controller';
import { PhoneBindingService } from './phone-binding.service';
import { PhoneUnbindPolicyService } from './phone-unbind-policy.service';
import { WechatPhoneService } from './wechat-phone.service';

@Module({
  imports: [AuthModule, AuditModule, OutboxModule, GroupModule],
  controllers: [PhoneBindingController],
  providers: [PhoneBindingService, PhoneUnbindPolicyService, WechatPhoneService],
  exports: [PhoneBindingService, PhoneUnbindPolicyService],
})
export class PhoneBindingModule {}
