import { Group, GroupManagementLog, GroupMember, GroupRole } from '../../services/groups';
import type { MemberCapability } from './group-member-capabilities';

export type ManagementAction =
  | 'promote'
  | 'demote'
  | 'disable'
  | 'restore'
  | 'remove'
  | 'leave'
  | 'transfer'
  | 'dissolve';

export interface ManagementActorOptions {
  capabilities?: MemberCapability[];
}

// 当前版本仅开放圈主和成员；保留管理员逻辑供后续启用。
export const GROUP_ADMIN_ENABLED = false;

const DISABLED_TRACKING_ACTIONS = new Set([
  'MEMBER_DISABLED',
  'MEMBER_ENABLED',
  'MEMBER_AUTO_ENABLED',
  'MEMBER_REMOVED',
  'MEMBER_LEFT',
]);

export function canManageMembers(
  group: Pick<Group, 'myRole' | 'status'>,
  capabilities?: MemberCapability[] | null,
): boolean {
  if (!group.myRole || group.status === 'DISSOLVED') return false;
  if (group.myRole === 'OWNER' || group.myRole === 'ADMIN') return true;
  return group.myRole === 'MEMBER' && (capabilities || []).includes('MANAGE_MEMBERS');
}

export function canManageCategories(
  group: Pick<Group, 'myRole' | 'status'>,
  capabilities?: MemberCapability[] | null,
): boolean {
  if (!group.myRole || group.status === 'DISSOLVED') return false;
  if (group.myRole === 'OWNER' || group.myRole === 'ADMIN') return true;
  return group.myRole === 'MEMBER' && (capabilities || []).includes('MANAGE_CATEGORIES');
}

export function allowedManagementActions(
  group: Group,
  member?: GroupMember,
  selfId?: string,
  options?: ManagementActorOptions,
): ManagementAction[] {
  if (!group.myRole || group.status === 'DISSOLVED') return [];
  const capabilities = options?.capabilities || [];
  const manageMembers = canManageMembers(group, capabilities);

  if (!member) {
    if (group.myRole === 'OWNER') return ['dissolve'];
    return ['leave'];
  }
  if (member.userId === selfId || member.role === 'OWNER') return [];
  if (group.myRole === 'MEMBER' && !manageMembers) return [];
  if ((group.myRole === 'ADMIN' || group.myRole === 'MEMBER') && member.role !== 'MEMBER') return [];

  const actions: ManagementAction[] = [];
  if (group.myRole === 'OWNER') {
    if (member.role === 'MEMBER' && member.status === 'ACTIVE') {
      if (GROUP_ADMIN_ENABLED) actions.push('promote');
      actions.push('transfer');
    }
    if (member.role === 'ADMIN') {
      if (GROUP_ADMIN_ENABLED) actions.push('demote');
      actions.push('transfer');
    }
  }
  if (member.role === 'MEMBER' && manageMembers) {
    if (member.status === 'ACTIVE') actions.push('disable', 'remove');
    if (member.status === 'DISABLED') actions.push('restore', 'remove');
  }
  return actions;
}

export const managementCopy: Record<ManagementAction, { title: string; warning: string }> = {
  promote: { title: '设为管理员', warning: '对方将获得圈子编辑和审核权限。' },
  demote: { title: '取消管理员', warning: '对方将失去圈子管理和审核权限。' },
  disable: { title: '禁用成员', warning: '对方将无法参与圈子活动，但历史记录会保留。禁用原因必填。' },
  restore: { title: '恢复成员', warning: '对方将重新获得圈子参与权限。' },
  remove: { title: '移除成员', warning: '对方将退出圈子；既有历史记录不会删除。' },
  leave: { title: '退出圈子', warning: '退出后需要按当前加入规则重新申请。圈主须先转让圈子。' },
  transfer: { title: '转让圈主', warning: '转让后你将失去圈主专属权限。请确认目标成员身份。' },
  dissolve: { title: '解散圈子', warning: '解散后无法继续管理圈子和申请；历史记录不会删除。此操作不可逆。' },
};

/** Reconstruct currently disabled ordinary members from newest-first management logs. */
export function disabledMembersFromLogs(logs: GroupManagementLog[]): GroupMember[] {
  const latest = new Map<string, string>();
  for (const log of logs) {
    if (!log.targetUserId || !DISABLED_TRACKING_ACTIONS.has(log.action)) continue;
    if (latest.has(log.targetUserId)) continue;
    latest.set(log.targetUserId, log.action);
  }
  const items: GroupMember[] = [];
  latest.forEach((action, userId) => {
    if (action !== 'MEMBER_DISABLED') return;
    items.push({
      userId,
      role: 'MEMBER',
      status: 'DISABLED',
      joinedAt: '',
      nickname: null,
      avatarUrl: null,
    });
  });
  return items;
}

/** Prefer ACTIVE directory rows; keep DISABLED rows that are not already ACTIVE. */
export function mergeManagedMembers(active: GroupMember[], disabled: GroupMember[]): GroupMember[] {
  const activeIds = new Set(active.map((item) => item.userId));
  const extras = disabled.filter((item) => item.status === 'DISABLED' && !activeIds.has(item.userId));
  return [...active, ...extras];
}

export function roleLabel(role?: GroupRole | string): string {
  if (role === 'OWNER') return '圈主';
  if (role === 'ADMIN') return '管理员';
  if (role === 'MEMBER') return '成员';
  return role || '未知';
}
