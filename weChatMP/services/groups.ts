import { request, AppError } from './http';
import { authStore } from '../stores/auth';

export type GroupRole = 'OWNER' | 'ADMIN' | 'MEMBER';
export type GroupMembershipAction = 'enter' | 'join' | 'apply' | 'pending' | 'none';

export interface Group {
  id: string;
  name: string;
  description?: string | null;
  visibility: 'PRIVATE' | 'DISCOVERABLE';
  joinPolicy?: 'DIRECT' | 'APPROVAL';
  showMemberList?: boolean;
  status?: string;
  ownerId?: string;
  myRole?: GroupRole | null;
  /** 本人成员行状态；缺省视为 ACTIVE（兼容旧契约）。 */
  myMemberStatus?: 'ACTIVE' | 'DISABLED' | 'LEFT' | string;
  memberCount: number;
  /** M12-BE-02 */
  coverFileId?: string | null;
  coverUrl?: string | null;
  tags?: string[];
  ownerNickname?: string | null;
  ownerAvatarUrl?: string | null;
  applicationStatus?: string | null;
  /** 仅当前用户尚未过期的待审申请 ID；游客为 null。 */
  applicationId?: string | null;
}

export interface GroupMember {
  userId: string;
  nickname?: string | null;
  avatarUrl?: string | null;
  role: GroupRole;
  status: string;
  joinedAt: string;
}
export interface GroupApplication {
  id?: string;
  groupId: string;
  userId: string;
  status: string;
  expiresAt?: string;
  nickname?: string | null;
  avatarUrl?: string | null;
}
export interface PageResult<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}
export interface CreateGroupInput {
  name: string;
  description?: string;
  visibility: 'PRIVATE' | 'DISCOVERABLE';
  joinPolicy: 'DIRECT' | 'APPROVAL';
  showMemberList: boolean;
  coverFileId?: string;
  tags?: string[];
}
export interface UpdateGroupInput {
  name?: string;
  description?: string;
  visibility?: 'PRIVATE' | 'DISCOVERABLE';
  joinPolicy?: 'DIRECT' | 'APPROVAL';
  showMemberList?: boolean;
  /** 传 null 清除封面 */
  coverFileId?: string | null;
  tags?: string[];
}
export interface GroupManagementResult {
  groupId: string;
  targetUserId?: string;
  role?: string;
  memberStatus?: string;
  groupStatus?: string;
  ownerId?: string;
  disabledUntil?: string | null;
}
export interface GroupManagementLog {
  id: string;
  actorId?: string | null;
  targetUserId?: string | null;
  action: string;
  reason?: string | null;
  beforeState?: unknown;
  afterState?: unknown;
  requestId: string;
  createdAt: string;
}
export interface DisableMemberInput {
  reason: string;
  until?: string;
}

export interface GroupMemberListQuery {
  q?: string;
  role?: GroupRole;
  categoryId?: string;
  pageSize?: number;
}

export const GROUP_TAG_MAX_COUNT = 5;
export const GROUP_TAG_MAX_LEN = 12;

function groupPath(id: string, suffix = ''): string {
  return `/groups/${encodeURIComponent(id)}${suffix}`;
}

export function normalizeGroupTags(tags: string[] | undefined | null): string[] {
  if (!tags?.length) return [];
  const out: string[] = [];
  for (const raw of tags) {
    const tag = raw.trim();
    if (!tag) continue;
    if (!out.includes(tag)) out.push(tag);
  }
  return out;
}

export function validateGroupTags(tags: string[] | undefined | null): string {
  const normalized = normalizeGroupTags(tags);
  if (normalized.length > GROUP_TAG_MAX_COUNT) return `标签最多 ${GROUP_TAG_MAX_COUNT} 个`;
  for (const tag of normalized) {
    const len = Array.from(tag).length;
    if (len < 1 || len > GROUP_TAG_MAX_LEN) return `每个标签需为 1–${GROUP_TAG_MAX_LEN} 个字`;
  }
  return '';
}

export function validateGroup(input: CreateGroupInput): string {
  const name = input.name.trim();
  if (Array.from(name).length < 2 || Array.from(name).length > 60) return '圈子名称需为 2–60 个字';
  if (Array.from(input.description || '').length > 500) return '简介不能超过 500 个字';
  return validateGroupTags(input.tags);
}

export function validateManagementReason(reason: string, required = false): string {
  const text = reason.trim();
  if (required && !text) return '请填写原因（1–500 字）';
  if (Array.from(text).length > 500) return '原因不能超过 500 个字';
  return '';
}

export function canManageGroup(group: Group): boolean {
  return group.myRole === 'OWNER' || group.myRole === 'ADMIN';
}

/** Match the existing removal endpoint: only other ordinary, current members. */
export function canRemoveGroupMember(group: Group, member: GroupMember, currentUserId: string): boolean {
  return Boolean(currentUserId && member.userId && currentUserId !== member.userId) &&
    canManageGroup(group) && (!group.status || group.status === 'ACTIVE') &&
    (!group.myMemberStatus || group.myMemberStatus === 'ACTIVE') &&
    member.role === 'MEMBER' && (member.status === 'ACTIVE' || member.status === 'DISABLED');
}

export function canViewMembers(group: Group): boolean {
  return canManageGroup(group) || (group.myRole === 'MEMBER' && group.showMemberList === true);
}

/** 搜索/公开摘要上的主操作（PM-02 R5）。 */
export function groupMembershipAction(group: Pick<Group, 'myRole' | 'applicationStatus' | 'joinPolicy' | 'status'>): GroupMembershipAction {
  if (group.status === 'DISSOLVED') return 'none';
  if (group.myRole) return 'enter';
  if (group.applicationStatus === 'PENDING') return 'pending';
  if (group.joinPolicy === 'DIRECT') return 'join';
  if (group.joinPolicy === 'APPROVAL') return 'apply';
  return 'none';
}

export function membershipActionLabel(action: GroupMembershipAction): string {
  if (action === 'enter') return '进入';
  if (action === 'join') return '加入';
  if (action === 'apply') return '申请加入';
  if (action === 'pending') return '审核中';
  return '';
}

/** 详情页访问态：私有圈需邀请 vs 不存在 vs 其它加载失败。 */
export type GroupAccessErrorKind = 'invite_required' | 'not_found' | 'load';

export interface GroupAccessErrorView {
  kind: GroupAccessErrorKind;
  title: string;
  message: string;
  canRetry: boolean;
}

/** 后端：私有圈非成员 → GROUP_INVITE_REQUIRED；不存在/已解散 → RESOURCE_NOT_FOUND。 */
export function resolveGroupAccessError(error: unknown): GroupAccessErrorView {
  if (error instanceof AppError) {
    if (error.code === 'GROUP_INVITE_REQUIRED') {
      return {
        kind: 'invite_required',
        title: '需邀请加入',
        message: '该圈子为私有圈，仅能通过邀请加入。请向圈主或成员索取邀请。',
        canRetry: false,
      };
    }
    if (error.code === 'RESOURCE_NOT_FOUND') {
      return {
        kind: 'not_found',
        title: '圈子暂时无法加载',
        message: '圈子不存在或无权查看',
        canRetry: true,
      };
    }
    return {
      kind: 'load',
      title: '圈子暂时无法加载',
      message: error.message || '加载失败，请检查网络后重试',
      canRetry: true,
    };
  }
  return {
    kind: 'load',
    title: '圈子暂时无法加载',
    message: '加载失败，请检查网络后重试',
    canRetry: true,
  };
}

/** 申请/加入等操作的轻提示文案。 */
export function mapGroupError(error: unknown): string {
  if (error instanceof AppError) {
    if (error.code === 'GROUP_INVITE_REQUIRED') return '该圈子仅能通过邀请加入';
    if (error.code === 'RESOURCE_NOT_FOUND') return '圈子不存在或无权查看';
    if (error.code === 'FORBIDDEN') return '当前角色无权执行此操作';
    if (error.code === 'CONFLICT') return '状态已变化，请刷新后重试';
    return error.message;
  }
  return '操作失败，请检查网络后重试';
}

export function roleOrPendingLabel(group: Pick<Group, 'myRole' | 'applicationStatus'>): string {
  if (group.myRole === 'OWNER') return '圈主';
  if (group.myRole === 'ADMIN') return '管理员';
  if (group.myRole === 'MEMBER') return '成员';
  if (group.applicationStatus === 'PENDING') return '待审核';
  return '';
}

/** 展示用昵称：有昵称用昵称，否则友好占位，绝不回退成 userId。 */
export function memberDisplayName(
  nickname?: string | null,
  fallback = '未设置昵称',
): string {
  const name = (nickname || '').trim();
  return name || fallback;
}

export function memberNameInitial(nickname?: string | null, fallback = '成'): string {
  const name = memberDisplayName(nickname, fallback);
  return name.slice(0, 1) || fallback;
}

function pageQuery(page: number, pageSize = 20): string {
  return `page=${page}&pageSize=${pageSize}`;
}

export const groupService = {
  create: (input: CreateGroupInput, key: string) =>
    request<Group, CreateGroupInput>({
      path: '/groups',
      method: 'POST',
      data: {
        ...input,
        tags: input.tags ? normalizeGroupTags(input.tags) : undefined,
      },
      header: { 'Idempotency-Key': key },
      showErrorToast: false,
    }),
  update: (id: string, input: UpdateGroupInput) =>
    request<Group, UpdateGroupInput>({
      path: groupPath(id),
      method: 'PATCH',
      data: {
        ...input,
        tags: input.tags ? normalizeGroupTags(input.tags) : input.tags,
      },
      showErrorToast: false,
    }),
  get: (id: string) => request<Group>({ path: groupPath(id), showErrorToast: false }),
  discoverDetail: (id: string) => request<Group>({
    path: `/groups/discover/${encodeURIComponent(id)}`,
    anonymous: true,
    showErrorToast: false,
    skipAuthRefresh: true,
  }),
  search: (q: string, page: number, pageSize = 20) => {
    const parts = [pageQuery(page, pageSize)];
    const keyword = q.trim();
    if (keyword) parts.push(`q=${encodeURIComponent(keyword)}`);
    return request<PageResult<Group>>({
      path: `/groups/search?${parts.join('&')}`,
      showErrorToast: false,
    });
  },
  discover: (q: string, page: number, pageSize = 20) => {
    const parts = [pageQuery(page, pageSize)];
    const keyword = q.trim();
    if (keyword) parts.push(`q=${encodeURIComponent(keyword)}`);
    return request<PageResult<Group>>({
      path: `/groups/discover?${parts.join('&')}`,
      anonymous: true,
      showErrorToast: false,
      skipAuthRefresh: true,
    });
  },
  mine: (page: number, pageSize = 20) =>
    request<PageResult<Group>>({
      path: `/groups/mine?${pageQuery(page, pageSize)}`,
      showErrorToast: false,
    }),
  members: (id: string, page: number, query: GroupMemberListQuery = {}) => {
    const parts = [pageQuery(page, query.pageSize || 20)];
    const keyword = (query.q || '').trim();
    if (keyword) parts.push(`q=${encodeURIComponent(keyword.slice(0, 60))}`);
    if (query.role) parts.push(`role=${encodeURIComponent(query.role)}`);
    if (query.categoryId) parts.push(`categoryId=${encodeURIComponent(query.categoryId)}`);
    return request<PageResult<GroupMember>>({
      path: `${groupPath(id, '/members')}?${parts.join('&')}`,
      showErrorToast: false,
    });
  },
  applications: (id: string, page: number) =>
    request<PageResult<GroupApplication>>({
      path: `${groupPath(id, '/applications')}?${pageQuery(page)}`,
      showErrorToast: false,
    }),
  apply: (id: string) =>
    request<GroupApplication>({ path: groupPath(id, '/applications'), method: 'POST', showErrorToast: false }),
  review: (id: string, applicationId: string, decision: 'approve' | 'reject') =>
    request<GroupApplication>({
      path: groupPath(id, `/applications/${encodeURIComponent(applicationId)}/${decision}`),
      method: 'POST',
      showErrorToast: false,
    }),
  /** 撤回只能消费既有申请；查询失败或旧后端缺 ID 时绝不调用 apply。 */
  withdrawPending: async (id: string, knownApplicationId?: string | null) => {
    const version = authStore.getSessionVersion();
    if (!authStore.getState().isAuthenticated) throw new AppError('请先登录', 'SESSION_INVALID');
    const assertSession = () => {
      if (!authStore.isCurrentSession(version)) throw new AppError('登录身份已变更，请重新操作', 'SESSION_CHANGED');
    };
    let applicationId = typeof knownApplicationId === 'string' ? knownApplicationId.trim() : '';
    if (!applicationId) {
      const current = await groupService.get(id);
      assertSession();
      if (current.myRole || current.applicationStatus !== 'PENDING') {
        throw new AppError('申请状态已变化，请刷新后重试', 'CONFLICT');
      }
      applicationId = typeof current.applicationId === 'string' ? current.applicationId.trim() : '';
    }
    if (!applicationId) throw new AppError('未获取到待审申请 ID，请刷新后重试', 'INVALID_RESPONSE');
    assertSession();
    const result = await request<{ id: string; status: string }>({
      path: groupPath(id, `/applications/${encodeURIComponent(applicationId)}/withdraw`),
      method: 'POST',
      showErrorToast: false,
    });
    assertSession();
    if (!result || result.id !== applicationId || result.status !== 'WITHDRAWN') {
      throw new AppError('撤销结果无法确认，请刷新申请状态', 'INVALID_RESPONSE');
    }
    return result;
  },
  removeMember: (id: string, userId: string, reason?: string) =>
    request<GroupManagementResult, { reason?: string }>({
      path: groupPath(id, `/members/${encodeURIComponent(userId)}`),
      method: 'DELETE',
      data: reason ? { reason } : {},
      showErrorToast: false,
    }),
  promoteAdmin: (id: string, userId: string) =>
    request<GroupManagementResult>({
      path: groupPath(id, `/admins/${encodeURIComponent(userId)}`),
      method: 'PUT',
      showErrorToast: false,
    }),
  demoteAdmin: (id: string, userId: string) =>
    request<GroupManagementResult>({
      path: groupPath(id, `/admins/${encodeURIComponent(userId)}`),
      method: 'DELETE',
      showErrorToast: false,
    }),
  disableMember: (id: string, userId: string, input: DisableMemberInput) =>
    request<GroupManagementResult, DisableMemberInput>({
      path: groupPath(id, `/members/${encodeURIComponent(userId)}/disable`),
      method: 'POST',
      data: input,
      showErrorToast: false,
    }),
  enableMember: (id: string, userId: string, reason?: string) =>
    request<GroupManagementResult, { reason?: string }>({
      path: groupPath(id, `/members/${encodeURIComponent(userId)}/enable`),
      method: 'POST',
      data: reason ? { reason } : {},
      showErrorToast: false,
    }),
  leave: (id: string) =>
    request<GroupManagementResult>({ path: groupPath(id, '/leave'), method: 'POST', showErrorToast: false }),
  transferOwner: (id: string, targetUserId: string) =>
    request<GroupManagementResult, { targetUserId: string; confirm: true }>({
      path: groupPath(id, '/transfer-owner'),
      method: 'POST',
      data: { targetUserId, confirm: true },
      showErrorToast: false,
    }),
  dissolve: (id: string) =>
    request<GroupManagementResult, { confirm: true }>({
      path: groupPath(id, '/dissolve'),
      method: 'POST',
      data: { confirm: true },
      showErrorToast: false,
    }),
  managementLogs: (id: string, page: number) =>
    request<PageResult<GroupManagementLog>>({
      path: `${groupPath(id, '/management-logs')}?${pageQuery(page)}`,
      showErrorToast: false,
    }),
};
