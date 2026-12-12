import { request, AppError } from '../../services/http';

export type MemberCapability = 'MANAGE_MEMBERS' | 'MANAGE_CATEGORIES';

export const MEMBER_CAPABILITIES: MemberCapability[] = ['MANAGE_MEMBERS', 'MANAGE_CATEGORIES'];

export interface MemberCapabilityState {
  groupId: string;
  userId: string;
  capabilities: MemberCapability[];
}

export function capabilityLabel(capability: MemberCapability | string): string {
  if (capability === 'MANAGE_MEMBERS') return '管理成员';
  if (capability === 'MANAGE_CATEGORIES') return '管理分组';
  return capability;
}

export function capabilityHelp(capability: MemberCapability | string): string {
  if (capability === 'MANAGE_MEMBERS') return '可移除、禁用与恢复普通成员；不含设管/转让/解散。';
  if (capability === 'MANAGE_CATEGORIES') return '可创建/删除分组，并为成员分配分组。';
  return '';
}

export function hasCapability(
  capabilities: MemberCapability[] | undefined | null,
  capability: MemberCapability,
): boolean {
  return (capabilities || []).includes(capability);
}

export function mapCapabilityError(error: unknown): string {
  if (!(error instanceof AppError)) return '授权操作失败，请检查网络后重试';
  if (error.code === 'RESOURCE_NOT_FOUND') return '圈子或成员不可见，请刷新后重试';
  if (error.code === 'FORBIDDEN') return '仅圈主可授予或回收细粒度权限';
  if (error.code === 'CONFLICT') return '仅可向有效普通成员授权，请刷新后重试';
  if (error.code === 'NETWORK_ERROR' || error.code === 'TIMEOUT') return error.message;
  return error.message || '授权操作失败，请稍后重试';
}

function groupPath(id: string, suffix = ''): string {
  return `/groups/${encodeURIComponent(id)}${suffix}`;
}

export const groupMemberCapabilityService = {
  list: (groupId: string, userId: string) =>
    request<MemberCapabilityState>({
      path: groupPath(groupId, `/members/${encodeURIComponent(userId)}/capabilities`),
      showErrorToast: false,
    }),
  grant: (groupId: string, userId: string, capability: MemberCapability) =>
    request<{ groupId: string; userId: string; capability: MemberCapability; enabled: boolean }>({
      path: groupPath(
        groupId,
        `/members/${encodeURIComponent(userId)}/capabilities/${encodeURIComponent(capability)}`,
      ),
      method: 'PUT',
      showErrorToast: false,
    }),
  revoke: (groupId: string, userId: string, capability: MemberCapability) =>
    request<{ groupId: string; userId: string; capability: MemberCapability; enabled: boolean }>({
      path: groupPath(
        groupId,
        `/members/${encodeURIComponent(userId)}/capabilities/${encodeURIComponent(capability)}`,
      ),
      method: 'DELETE',
      showErrorToast: false,
    }),
};
