import { Injectable } from '@nestjs/common';
import { GroupManagementService } from '../group/group-management.service';

// M2 建立群组/活动表后由该策略查询群主、管理员及强制手机号活动；保持手机号模块不直接拥有其他领域规则。
@Injectable()
export class PhoneUnbindPolicyService {
  constructor(private readonly groups: GroupManagementService) {}

  blockingReasons(userId: string): Promise<string[]> {
    return this.groups.roleBlockers(userId);
  }
}
