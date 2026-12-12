import {
  canManageGroup,
  groupService,
  Group,
  GroupApplication,
  GroupMember,
  GroupRole,
  memberDisplayName,
  validateManagementReason,
} from '../../services/groups';
import {
  allowedManagementActions,
  canManageCategories,
  canManageMembers,
  disabledMembersFromLogs,
  managementCopy,
  ManagementAction,
  mergeManagedMembers,
  roleLabel,
  GROUP_ADMIN_ENABLED,
} from '../shared/group-management-policy';
import {
  capabilityHelp,
  capabilityLabel,
  groupMemberCapabilityService,
  hasCapability,
  mapCapabilityError,
  MEMBER_CAPABILITIES,
  MemberCapability,
} from '../shared/group-member-capabilities';
import {
  groupMemberCategoryService,
  mapCategoryError,
  MemberCategory,
  validateCategoryName,
} from '../../services/group-member-categories';
import { canViewMemberCheckins } from '../../services/group-member-checkins';
import { authStore } from '../../stores/auth';
import { AppError } from '../../services/http';
import { ROUTES } from '../../constants/routes';

interface ActionView {
  key: ManagementAction;
  title: string;
  warning: string;
}

interface CapabilityToggle {
  key: MemberCapability;
  label: string;
  help: string;
  enabled: boolean;
}

interface MemberView extends GroupMember {
  displayName: string;
  actions: ActionView[];
  roleText: string;
  statusText: string;
  showDiary: boolean;
  showCapabilities: boolean;
  capabilities: CapabilityToggle[];
  canAssignCategory: boolean;
}

interface RoleFilterOption {
  key: '' | GroupRole;
  label: string;
  active: boolean;
}

interface CategoryChip {
  id: string;
  name: string;
  active: boolean;
}

interface MemberSheetAction {
  id: string;
  title: string;
  danger?: boolean;
  kind: 'management' | 'diary' | 'capability' | 'assign' | 'unassign';
  action?: ManagementAction;
  capability?: MemberCapability;
  capabilityEnabled?: boolean;
}

function actionView(key: ManagementAction): ActionView {
  return { key, ...managementCopy[key] };
}

function errorText(error: unknown): string {
  if (!(error instanceof AppError)) return '操作失败，请检查网络后重试';
  if (error.code === 'RESOURCE_NOT_FOUND') return '圈子或成员不可见，请返回后重试';
  if (error.code === 'FORBIDDEN') return '当前角色无权执行此操作，已刷新权限';
  if (error.code === 'CONFLICT') return '状态已变化，请刷新后重试';
  if (error.code === 'VALIDATION_FAILED') return '参数无效，请修正后重试';
  if (error.code === 'NETWORK_ERROR' || error.code === 'TIMEOUT') return error.message;
  return error.message || '操作失败，请稍后重试';
}

function statusText(status: string): string {
  if (status === 'ACTIVE') return '正常';
  if (status === 'DISABLED') return '已禁用';
  if (status === 'LEFT') return '已退出';
  if (status === 'REMOVED') return '已移除';
  return status;
}

Page({
  data: {
    id: '',
    loading: true,
    error: '',
    notice: '',
    noticeIsError: false,
    busy: false,
    group: {} as Group,
    members: [] as MemberView[],
    membersLoading: false,
    membersError: '',
    page: 1,
    hasMore: false,
    ownActions: [] as ActionView[],
    roleText: '',
    pendingAction: '' as ManagementAction | '',
    pendingUserId: '',
    pendingTitle: '',
    reason: '',
    reasonError: '',
    showReasonPanel: false,
    showMemberSheet: false,
    showApplicationsSheet: false,
    sheetMemberId: '',
    sheetMemberName: '',
    sheetMemberMeta: '',
    sheetMemberNickname: '',
    sheetActions: [] as MemberSheetAction[],
    disabledHint: false,
    canManage: false,
    canManageMembers: false,
    canManageCategories: false,
    canViewDiary: false,
    isOwner: false,
    showMemberPanel: false,
    myCapabilities: [] as MemberCapability[],
    searchQ: '',
    roleFilter: '' as '' | GroupRole,
    roleFilters: [] as RoleFilterOption[],
    categories: [] as MemberCategory[],
    categoryChips: [] as CategoryChip[],
    categoryFilterId: '',
    categoryName: '',
    categoryError: '',
    categoriesLoading: false,
    applications: [] as Array<GroupApplication & { displayName: string }>,
    applicationsLoading: false,
    applicationsError: '',
    applicationsHasMore: false,
    applicationsPage: 1,
  },

  onLoad(options: { id?: string }) {
    this.setData({ id: options.id || '' });
    void this.load();
  },

  preventMove() {},
  noop() {},

  onShow() {
    if (this.data.id && !this.data.loading) void this.load();
  },

  buildRoleFilters(active: '' | GroupRole): RoleFilterOption[] {
    return [
      { key: '', label: '全部', active: active === '' },
      { key: 'OWNER', label: '圈主', active: active === 'OWNER' },
      ...(GROUP_ADMIN_ENABLED ? [{ key: 'ADMIN' as GroupRole, label: '管理员', active: active === 'ADMIN' }] : []),
      { key: 'MEMBER', label: '成员', active: active === 'MEMBER' },
    ];
  },

  buildCategoryChips(categories: MemberCategory[], activeId: string): CategoryChip[] {
    return [
      { id: '', name: '全部分组', active: !activeId },
      ...categories.map((item) => ({
        id: item.id,
        name: item.name,
        active: item.id === activeId,
      })),
    ];
  },

  async load() {
    if (!this.data.id) {
      this.setData({ loading: false, error: '缺少圈子 ID' });
      return;
    }
    this.setData({ loading: true, error: '', notice: '', noticeIsError: false });
    try {
      const group = await groupService.get(this.data.id);
      if (!group.myRole) {
        this.setData({ error: '当前身份无权管理此圈子' });
        return;
      }
      if (group.status === 'DISSOLVED') {
        this.setData({
          group,
          roleText: roleLabel(group.myRole),
          ownActions: [],
          members: [],
          canManage: false,
          canManageMembers: false,
          canManageCategories: false,
          showMemberPanel: false,
          error: '',
          notice: '圈子已解散，仅可查看历史，不可再执行管理操作。',
        });
        return;
      }

      let myCapabilities: MemberCapability[] = [];
      if (group.myRole === 'MEMBER') {
        try {
          const selfId = authStore.getState().user?.id || '';
          if (selfId) {
            const state = await groupMemberCapabilityService.list(this.data.id, selfId);
            myCapabilities = state.capabilities || [];
          }
        } catch {
          myCapabilities = [];
        }
      }

      const manage = canManageGroup(group);
      const manageMembers = canManageMembers(group, myCapabilities);
      const manageCategories = canManageCategories(group, myCapabilities);
      const showMemberPanel = manage || manageMembers || manageCategories;

      this.setData({
        group,
        roleText: roleLabel(group.myRole),
        ownActions: allowedManagementActions(group, undefined, undefined, { capabilities: myCapabilities }).map(
          actionView,
        ),
        canManage: manage,
        canManageMembers: manageMembers,
        canManageCategories: manageCategories,
        canViewDiary: canViewMemberCheckins(group),
        isOwner: group.myRole === 'OWNER',
        showMemberPanel,
        myCapabilities,
        roleFilters: this.buildRoleFilters(this.data.roleFilter),
      });

      const tasks: Promise<void>[] = [];
      if (showMemberPanel) tasks.push(this.loadMembers());
      else this.setData({ members: [] });
      if (manageCategories) tasks.push(this.loadCategories());
      if (manage) tasks.push(this.loadApplications());
      await Promise.all(tasks);
    } catch (error) {
      this.setData({ error: errorText(error) });
    } finally {
      this.setData({ loading: false });
    }
  },

  async loadCategories() {
    this.setData({ categoriesLoading: true });
    try {
      const categories = await groupMemberCategoryService.list(this.data.id);
      const categoryFilterId = categories.some((item) => item.id === this.data.categoryFilterId)
        ? this.data.categoryFilterId
        : '';
      this.setData({
        categories,
        categoryFilterId,
        categoryChips: this.buildCategoryChips(categories, categoryFilterId),
        categoryError: '',
      });
    } catch (error) {
      this.setData({ categoryError: mapCategoryError(error) });
    } finally {
      this.setData({ categoriesLoading: false });
    }
  },

  async loadApplications() {
    await this.fetchApplications(1);
  },

  async moreApplications() {
    await this.fetchApplications(this.data.applicationsPage + 1);
  },

  async fetchApplications(page: number) {
    if (this.data.applicationsLoading) return;
    this.setData({ applicationsLoading: true, applicationsError: '' });
    try {
      const result = await groupService.applications(this.data.id, page);
      const mapped = result.items.map((item) => ({
        ...item,
        displayName: memberDisplayName(item.nickname),
      }));
      this.setData({
        applications: page === 1 ? mapped : [...this.data.applications, ...mapped],
        applicationsPage: page,
        applicationsHasMore: page * result.pageSize < result.total,
      });
    } catch (error) {
      this.setData({ applicationsError: errorText(error) });
    } finally {
      this.setData({ applicationsLoading: false });
    }
  },

  async loadMembers() {
    await this.fetchMembers(1);
  },

  async moreMembers() {
    await this.fetchMembers(this.data.page + 1);
  },

  memberQuery() {
    return {
      q: this.data.searchQ,
      role: this.data.roleFilter || undefined,
      categoryId: this.data.categoryFilterId || undefined,
    };
  },

  async fetchMembers(page: number) {
    if (this.data.membersLoading) return;
    this.setData({ membersLoading: true, membersError: '' });
    try {
      const result = await groupService.members(this.data.id, page, this.memberQuery());
      let disabled: GroupMember[] = [];
      let disabledHint = false;
      const canReadLogs = this.data.group.myRole === 'OWNER' || this.data.group.myRole === 'ADMIN';
      if (page === 1 && canReadLogs && !this.data.searchQ && !this.data.roleFilter && !this.data.categoryFilterId) {
        try {
          const logs = await groupService.managementLogs(this.data.id, 1);
          disabled = disabledMembersFromLogs(logs.items);
          disabledHint = disabled.length > 0;
        } catch {
          disabledHint = true;
        }
      }
      const selfId = authStore.getState().user?.id;
      const previousDisabled =
        page === 1 ? disabled : this.data.members.filter((item) => item.status === 'DISABLED');
      const previousActive = page === 1 ? [] : this.data.members.filter((item) => item.status !== 'DISABLED');
      const source = mergeManagedMembers([...previousActive, ...result.items], previousDisabled);

      const capabilityMap = new Map<string, MemberCapability[]>();
      if (this.data.isOwner) {
        const targets = source.filter((item) => item.role === 'MEMBER' && item.status === 'ACTIVE');
        await Promise.all(
          targets.map(async (item) => {
            try {
              const state = await groupMemberCapabilityService.list(this.data.id, item.userId);
              capabilityMap.set(item.userId, state.capabilities || []);
            } catch {
              capabilityMap.set(item.userId, []);
            }
          }),
        );
      }

      const members = source.map((member) =>
        this.toMemberView(member, selfId, capabilityMap.get(member.userId) || []),
      );
      this.setData({
        members,
        page,
        hasMore: page * result.pageSize < result.total,
        disabledHint: page === 1 ? disabledHint : this.data.disabledHint,
      });
    } catch (error) {
      this.setData({ membersError: errorText(error) });
    } finally {
      this.setData({ membersLoading: false });
    }
  },

  toMemberView(member: GroupMember, selfId?: string, capabilities: MemberCapability[] = []): MemberView {
    const options = { capabilities: this.data.myCapabilities };
    return {
      ...member,
      displayName: memberDisplayName(member.nickname),
      roleText: roleLabel(member.role),
      statusText: statusText(member.status),
      actions: allowedManagementActions(this.data.group, member, selfId, options).map(actionView),
      showDiary: this.data.canViewDiary && member.status === 'ACTIVE',
      showCapabilities: this.data.isOwner && member.role === 'MEMBER' && member.status === 'ACTIVE',
      capabilities: MEMBER_CAPABILITIES.map((key) => ({
        key,
        label: capabilityLabel(key),
        help: capabilityHelp(key),
        enabled: hasCapability(capabilities, key),
      })),
      canAssignCategory:
        this.data.canManageCategories &&
        !!this.data.categoryFilterId &&
        member.role !== 'OWNER' &&
        member.status === 'ACTIVE',
    };
  },

  onSearchInput(event: WechatMiniprogram.Input) {
    this.setData({ searchQ: event.detail.value });
  },

  submitSearch() {
    void this.loadMembers();
  },

  clearSearch() {
    this.setData({ searchQ: '' });
    void this.loadMembers();
  },

  onRoleFilter(event: WechatMiniprogram.TouchEvent) {
    const key = (event.currentTarget.dataset.key || '') as '' | GroupRole;
    this.setData({
      roleFilter: key,
      roleFilters: this.buildRoleFilters(key),
    });
    void this.loadMembers();
  },

  onCategoryFilter(event: WechatMiniprogram.TouchEvent) {
    const id = String(event.currentTarget.dataset.id || '');
    this.setData({
      categoryFilterId: id,
      categoryChips: this.buildCategoryChips(this.data.categories, id),
    });
    void this.loadMembers();
  },

  onCategoryNameInput(event: WechatMiniprogram.Input) {
    this.setData({ categoryName: event.detail.value, categoryError: '' });
  },

  async createCategory() {
    if (this.data.busy || !this.data.canManageCategories) return;
    const nameError = validateCategoryName(this.data.categoryName);
    if (nameError) {
      this.setData({ categoryError: nameError });
      return;
    }
    this.setData({ busy: true, notice: '', noticeIsError: false, categoryError: '' });
    try {
      await groupMemberCategoryService.create(this.data.id, this.data.categoryName);
      this.setData({ categoryName: '' });
      await this.loadCategories();
      this.setData({ notice: '分组已创建', noticeIsError: false });
    } catch (error) {
      this.setData({ notice: mapCategoryError(error), noticeIsError: true });
    } finally {
      this.setData({ busy: false });
    }
  },

  async removeCategory(event: WechatMiniprogram.TouchEvent) {
    if (this.data.busy || !this.data.canManageCategories) return;
    const categoryId = String(event.currentTarget.dataset.id || '');
    if (!categoryId) return;
    wx.showModal({
      title: '删除分组',
      content: '删除后仅清空分组关系，不改变成员角色。可稍后重建同名分组。',
      confirmText: '删除',
      cancelText: '取消',
      success: ({ confirm }) => {
        if (confirm) void this.runRemoveCategory(categoryId);
      },
    });
  },

  async runRemoveCategory(categoryId: string) {
    this.setData({ busy: true, notice: '', noticeIsError: false });
    try {
      await groupMemberCategoryService.remove(this.data.id, categoryId);
      if (this.data.categoryFilterId === categoryId) {
        this.setData({ categoryFilterId: '' });
      }
      await this.loadCategories();
      await this.loadMembers();
      this.setData({ notice: '分组已删除', noticeIsError: false });
    } catch (error) {
      this.setData({ notice: mapCategoryError(error), noticeIsError: true });
    } finally {
      this.setData({ busy: false });
    }
  },

  async assignToFilterCategoryById(userId: string) {
    if (this.data.busy || !this.data.canManageCategories || !this.data.categoryFilterId || !userId) return;
    this.setData({ busy: true, notice: '', noticeIsError: false });
    try {
      await groupMemberCategoryService.assign(this.data.id, this.data.categoryFilterId, userId);
      this.setData({ notice: '已加入当前分组', noticeIsError: false });
    } catch (error) {
      this.setData({ notice: mapCategoryError(error), noticeIsError: true });
    } finally {
      this.setData({ busy: false });
    }
  },

  async assignToFilterCategory(event: WechatMiniprogram.TouchEvent) {
    const userId = String(event.currentTarget.dataset.userid || '');
    await this.assignToFilterCategoryById(userId);
  },

  async unassignFromFilterCategoryById(userId: string) {
    if (this.data.busy || !this.data.canManageCategories || !this.data.categoryFilterId || !userId) return;
    this.setData({ busy: true, notice: '', noticeIsError: false });
    try {
      await groupMemberCategoryService.unassign(this.data.id, this.data.categoryFilterId, userId);
      await this.loadMembers();
      this.setData({ notice: '已移出当前分组', noticeIsError: false });
    } catch (error) {
      this.setData({ notice: mapCategoryError(error), noticeIsError: true });
    } finally {
      this.setData({ busy: false });
    }
  },

  async unassignFromFilterCategory(event: WechatMiniprogram.TouchEvent) {
    const userId = String(event.currentTarget.dataset.userid || '');
    await this.unassignFromFilterCategoryById(userId);
  },

  async toggleCapabilityById(userId: string, capability: MemberCapability, enabled: boolean) {
    if (this.data.busy || !this.data.isOwner || !userId || !capability) return;
    const nextEnabled = !enabled;
    this.setData({ busy: true, notice: '', noticeIsError: false });
    try {
      if (nextEnabled) await groupMemberCapabilityService.grant(this.data.id, userId, capability);
      else await groupMemberCapabilityService.revoke(this.data.id, userId, capability);
      await this.loadMembers();
      this.setData({
        notice: `${nextEnabled ? '已授予' : '已回收'}「${capabilityLabel(capability)}」`,
        noticeIsError: false,
      });
    } catch (error) {
      this.setData({ notice: mapCapabilityError(error), noticeIsError: true });
    } finally {
      this.setData({ busy: false });
    }
  },

  async toggleCapability(event: WechatMiniprogram.TouchEvent) {
    const { userid, capability, enabled } = event.currentTarget.dataset as {
      userid?: string;
      capability?: MemberCapability;
      enabled?: string | boolean;
    };
    if (!userid || !capability) return;
    await this.toggleCapabilityById(userid, capability, enabled === true || enabled === 'true');
  },

  openEditProfile() {
    if (!this.data.canManage) return;
    wx.navigateTo({ url: `${ROUTES.groupEdit}?id=${encodeURIComponent(this.data.id)}` });
  },

  openInvite() {
    if (!this.data.canManage) return;
    wx.navigateTo({ url: `${ROUTES.inviteCreate}?type=GROUP&id=${encodeURIComponent(this.data.id)}` });
  },

  openApplications() {
    if (!this.data.canManage) return;
    this.setData({ showApplicationsSheet: true });
    void this.loadApplications();
  },

  closeApplications() {
    if (this.data.busy) return;
    this.setData({ showApplicationsSheet: false });
  },

  openPlans() {
    if (!this.data.canManage) return;
    wx.navigateTo({ url: `${ROUTES.planList}?groupId=${encodeURIComponent(this.data.id)}` });
  },

  buildMemberSheetActions(member: MemberView): MemberSheetAction[] {
    const actions: MemberSheetAction[] = [];
    member.actions.forEach((action) => {
      actions.push({
        id: `mgmt:${action.key}`,
        title: action.title,
        danger: action.key === 'disable' || action.key === 'remove',
        kind: 'management',
        action: action.key,
      });
    });
    if (member.showDiary) {
      actions.push({ id: 'diary', title: '查看打卡', kind: 'diary' });
    }
    if (member.showCapabilities) {
      member.capabilities.forEach((cap) => {
        actions.push({
          id: `cap:${cap.key}`,
          title: cap.enabled ? `${cap.label}（已授予，点按回收）` : cap.label,
          danger: cap.enabled,
          kind: 'capability',
          capability: cap.key,
          capabilityEnabled: cap.enabled,
        });
      });
    }
    if (member.canAssignCategory) {
      actions.push({ id: 'assign', title: '加入当前分组', kind: 'assign' });
      actions.push({
        id: 'unassign',
        title: '移出当前分组',
        danger: true,
        kind: 'unassign',
      });
    }
    return actions;
  },

  openMemberSheet(event: WechatMiniprogram.TouchEvent) {
    if (this.data.busy) return;
    const userId = String(event.currentTarget.dataset.userid || '');
    if (!userId) return;
    const member = this.data.members.find((item) => item.userId === userId);
    if (!member) return;
    this.setData({
      showMemberSheet: true,
      sheetMemberId: member.userId,
      sheetMemberName: member.displayName,
      sheetMemberMeta: `${member.roleText} · ${member.statusText}`,
      sheetMemberNickname: member.nickname || '',
      sheetActions: this.buildMemberSheetActions(member),
    });
  },

  closeMemberSheet() {
    this.setData({
      showMemberSheet: false,
      sheetMemberId: '',
      sheetMemberName: '',
      sheetMemberMeta: '',
      sheetMemberNickname: '',
      sheetActions: [],
    });
  },

  onSheetAction(event: WechatMiniprogram.TouchEvent) {
    if (this.data.busy) return;
    const id = String(event.currentTarget.dataset.id || '');
    const action = this.data.sheetActions.find((item) => item.id === id);
    if (!action) return;
    const userId = this.data.sheetMemberId;
    if (!userId) return;

    if (action.kind === 'management' && action.action) {
      this.closeMemberSheet();
      this.requestAction(action.action, userId);
      return;
    }
    if (action.kind === 'diary') {
      // 先取出昵称再关弹层：closeMemberSheet 会同步清空 sheet 字段
      const nickname = this.data.sheetMemberNickname || this.data.sheetMemberName;
      this.closeMemberSheet();
      this.openMemberCheckinsById(userId, nickname);
      return;
    }
    if (action.kind === 'capability' && action.capability) {
      this.closeMemberSheet();
      void this.toggleCapabilityById(userId, action.capability, Boolean(action.capabilityEnabled));
      return;
    }
    if (action.kind === 'assign') {
      this.closeMemberSheet();
      void this.assignToFilterCategoryById(userId);
      return;
    }
    if (action.kind === 'unassign') {
      this.closeMemberSheet();
      void this.unassignFromFilterCategoryById(userId);
    }
  },

  openMemberCheckinsById(userId: string, nickname?: string) {
    if (!this.data.canViewDiary || !userId) return;
    const display = memberDisplayName(nickname, '未设置昵称');
    wx.navigateTo({
      url: `${ROUTES.memberCheckins}?groupId=${encodeURIComponent(this.data.id)}&userId=${encodeURIComponent(userId)}&nickname=${encodeURIComponent(display)}`,
    });
  },

  openMemberCheckins(event: WechatMiniprogram.TouchEvent) {
    const { userid, nickname } = event.currentTarget.dataset as { userid?: string; nickname?: string };
    this.openMemberCheckinsById(String(userid || ''), nickname);
  },

  async review(event: WechatMiniprogram.TouchEvent) {
    if (this.data.busy || !this.data.canManage) return;
    const { id, decision } = event.currentTarget.dataset as { id?: string; decision?: 'approve' | 'reject' };
    if (!id || (decision !== 'approve' && decision !== 'reject')) return;
    this.setData({ busy: true, notice: '', noticeIsError: false });
    try {
      await groupService.review(this.data.id, id, decision);
      await this.loadApplications();
      await this.loadMembers();
      this.setData({
        notice: decision === 'approve' ? '已通过申请' : '已拒绝申请',
        noticeIsError: false,
      });
    } catch (error) {
      this.setData({ notice: errorText(error), noticeIsError: true });
    } finally {
      this.setData({ busy: false });
    }
  },

  onReasonInput(event: WechatMiniprogram.Input) {
    this.setData({ reason: event.detail.value, reasonError: '' });
  },

  cancelReason() {
    if (this.data.busy) return;
    this.setData({
      showReasonPanel: false,
      pendingAction: '',
      pendingUserId: '',
      pendingTitle: '',
      reason: '',
      reasonError: '',
    });
  },

  confirmReason() {
    const action = this.data.pendingAction;
    if (action !== 'disable' && action !== 'remove') return;
    const required = action === 'disable';
    const reasonError = validateManagementReason(this.data.reason, required);
    if (reasonError) {
      this.setData({ reasonError });
      return;
    }
    const userId = this.data.pendingUserId;
    const reason = this.data.reason.trim();
    this.setData({
      showReasonPanel: false,
      pendingAction: '',
      pendingUserId: '',
      pendingTitle: '',
      reason: '',
      reasonError: '',
    });
    void this.runAction(action, userId, reason);
  },

  onOwnAction(event: WechatMiniprogram.TouchEvent) {
    if (this.data.busy) return;
    const key = event.currentTarget.dataset.key as ManagementAction | undefined;
    if (!key || !this.data.ownActions.some((action) => action.key === key)) return;
    this.requestAction(key);
  },

  onMemberAction(event: WechatMiniprogram.TouchEvent) {
    if (this.data.busy) return;
    const { key, userid } = event.currentTarget.dataset as { key?: ManagementAction; userid?: string };
    if (!key || !userid) return;
    this.requestAction(key, userid);
  },

  requestAction(action: ManagementAction, userId = '') {
    const copy = managementCopy[action];
    if (action === 'disable' || action === 'remove') {
      this.setData({
        showReasonPanel: true,
        pendingAction: action,
        pendingUserId: userId,
        pendingTitle: copy.title,
        reason: '',
        reasonError: '',
      });
      return;
    }
    wx.showModal({
      title: copy.title,
      content: copy.warning,
      confirmText: '确认',
      cancelText: '取消',
      success: ({ confirm }) => {
        if (confirm) void this.runAction(action, userId);
      },
    });
  },

  async runAction(action: ManagementAction, userId = '', reason = '') {
    if (this.data.busy) return;
    this.setData({ busy: true, notice: '', noticeIsError: false });
    try {
      const id = this.data.id;
      if (action === 'promote') await groupService.promoteAdmin(id, userId);
      else if (action === 'demote') await groupService.demoteAdmin(id, userId);
      else if (action === 'disable') await groupService.disableMember(id, userId, { reason });
      else if (action === 'restore') await groupService.enableMember(id, userId);
      else if (action === 'remove') await groupService.removeMember(id, userId, reason || undefined);
      else if (action === 'leave') {
        await groupService.leave(id);
        wx.showToast({ title: '已退出圈子', icon: 'none' });
        wx.navigateBack({ fail: () => wx.switchTab({ url: ROUTES.profile }) });
        return;
      } else if (action === 'transfer') {
        await groupService.transferOwner(id, userId);
      } else if (action === 'dissolve') {
        await groupService.dissolve(id);
        wx.showToast({ title: '圈子已解散', icon: 'none' });
        wx.reLaunch({ url: ROUTES.myCircles });
        return;
      }
      await this.load();
      this.setData({ notice: `${managementCopy[action].title}成功`, noticeIsError: false });
    } catch (error) {
      const message = errorText(error);
      if (
        error instanceof AppError &&
        (error.code === 'FORBIDDEN' || error.code === 'CONFLICT' || error.code === 'RESOURCE_NOT_FOUND')
      ) {
        await this.load();
      }
      this.setData({ notice: message, noticeIsError: true });
    } finally {
      this.setData({ busy: false });
    }
  },
});
