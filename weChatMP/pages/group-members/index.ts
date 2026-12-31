import { ROUTES } from '../../constants/routes';
import { AppError } from '../../services/http';
import {
  canManageGroup,
  canRemoveGroupMember,
  canViewMembers,
  groupService,
  memberDisplayName,
  memberNameInitial,
  type GroupApplication,
  type GroupMember,
  type Group,
} from '../../services/groups';
import { isRealAvatarSrc, resolveUserAvatarSrc } from '../../services/profile-media';
import { authStore } from '../../stores/auth';
import { showModal, showToast } from '../../utils/ui-overlay';
import { beginPageRequest, disposePageRequests, pausePageRequests, resumePageRequests } from '../../utils/page-requests';

const PAGE_SIZE = 10;
/** 与 .member-row min-height 对齐，按单页条数占位 */
const ROW_HEIGHT_RPX = 144;

interface MemberRow extends GroupMember {
  displayName: string;
  avatarInitial: string;
  avatarSrc: string;
  roleLabel: string;
  canRemove: boolean;
  canChangeRole: boolean;
}

function canChangeRole(group: Group | null, member: GroupMember): boolean {
  const actorId = authStore.getState().user?.id;
  return !!actorId && !!member.userId && member.userId !== actorId &&
    group?.myRole === 'OWNER' && (!group.status || group.status === 'ACTIVE') &&
    (!group.myMemberStatus || group.myMemberStatus === 'ACTIVE') &&
    member.status === 'ACTIVE' && (member.role === 'MEMBER' || member.role === 'ADMIN');
}

interface ApplicationRow extends GroupApplication {
  displayName: string;
  avatarInitial: string;
  avatarSrc: string;
}

function errorText(error: unknown): string {
  if (error instanceof AppError) {
    if (error.code === 'RESOURCE_NOT_FOUND') return '圈子不存在或无权查看';
    if (error.code === 'FORBIDDEN') return '当前角色无权查看成员';
    if (error.code === 'CONFLICT') return '状态已变化，请刷新后重试';
    return error.message;
  }
  return '成员列表加载失败，请检查网络后重试';
}

function roleLabel(role: string): string {
  if (role === 'OWNER') return '圈主';
  if (role === 'ADMIN') return '管理员';
  return '成员';
}

Page({
  /** 已加载成员缓存，避免重复请求同一页 */
  memberCache: [] as MemberRow[],
  nextPage: 1,
  totalCached: 0,
  managedGroup: null as Group | null,
  memberSessionVersion: -1,

  data: {
    groupId: '',
    groupName: '',
    canManage: false,
    memberCount: 0,
    loading: true,
    loadingMore: false,
    error: '',
    items: [] as MemberRow[],
    page: 1,
    hasMore: false,
    listMinHeight: PAGE_SIZE * ROW_HEIGHT_RPX,
    showAddMenu: false,
    addMenuStyle: '',
    showApplicationsSheet: false,
    showEndBubble: false,
    applications: [] as ApplicationRow[],
    applicationsPage: 1,
    applicationsHasMore: false,
    applicationsLoading: false,
    applicationsError: '',
    applicationsTotal: 0,
    busy: false,
    removingUserId: '',
    showMemberActions: false,
    memberActionTarget: null as MemberRow | null,
  },
  endBubbleTimer: 0 as number,
  onLoad(options: { groupId?: string }) {
    this.setData({ groupId: options.groupId || '' });
  },
  onUnload() {
    disposePageRequests(this);
    if (this.endBubbleTimer) clearTimeout(this.endBubbleTimer);
  },
  onHide() {
    this.closeMemberActions();
    pausePageRequests(this);
    this.memberSessionVersion = -1;
    if (this.endBubbleTimer) clearTimeout(this.endBubbleTimer);
    if (this.data.showEndBubble) this.setData({ showEndBubble: false });
  },
  onShow() {
    resumePageRequests(this);
    this.setData({ busy: false, removingUserId: '' });
    if (this.data.groupId) void this.reload();
  },
  showEndReachedBubble() {
    if (this.endBubbleTimer) clearTimeout(this.endBubbleTimer);
    this.setData({ showEndBubble: true });
    this.endBubbleTimer = setTimeout(() => {
      this.setData({ showEndBubble: false });
      this.endBubbleTimer = 0;
    }, 3000) as unknown as number;
  },
  onReachBottom() {
    if (this.data.showApplicationsSheet) return;
    if (this.data.loading || this.data.loadingMore) return;
    if (!this.data.hasMore) {
      if (this.data.items.length > 0) this.showEndReachedBubble();
      return;
    }
    void this.fetchPage(false);
  },
  async reload() {
    this.closeMemberActions();
    this.managedGroup = null;
    this.memberSessionVersion = -1;
    this.memberCache = [];
    this.nextPage = 1;
    this.totalCached = 0;
    await this.fetchPage(true);
  },
  async fetchPage(reset: boolean) {
    if (!this.data.groupId) {
      this.setData({ loading: false, error: '缺少圈子 ID' });
      return;
    }
    if (!reset && (this.data.loadingMore || !this.data.hasMore)) return;

    const page = reset ? 1 : this.nextPage;
    const needed = page * PAGE_SIZE;
    if (!reset && this.memberCache.length >= needed) {
      this.nextPage = page + 1;
      this.setData({
        items: this.memberCache.slice(0, needed),
        page,
        hasMore: needed < this.totalCached,
        memberCount: this.totalCached || this.data.memberCount,
      });
      return;
    }

    const request = beginPageRequest(this, 'members', () => this.data.groupId);
    this.setData({
      loading: reset && this.memberCache.length === 0,
      loadingMore: !reset,
      error: reset ? '' : this.data.error,
    });
    try {
      if (reset || page === 1) {
        const group = await groupService.get(this.data.groupId);
        if (!request.current()) return;
        if (!canViewMembers(group)) {
          this.setData({
            loading: false,
            loadingMore: false,
            items: [],
            page: 0,
            hasMore: false,
            error: '当前角色无权查看成员',
            groupName: group.name || '',
            memberCount: group.memberCount || 0,
            canManage: false,
          });
          wx.setNavigationBarTitle({ title: '圈子成员' });
          return;
        }
        const canManage = canManageGroup(group);
        this.managedGroup = group;
        this.memberSessionVersion = authStore.getSessionVersion();
        this.setData({
          canManage,
          groupName: group.name || '',
          memberCount: group.memberCount || 0,
        });
        wx.setNavigationBarTitle({ title: '圈子成员' });
        if (canManage) void this.loadApplications(true);
      }

      const result = await groupService.members(this.data.groupId, page, { pageSize: PAGE_SIZE });
      if (!request.current()) return;
      const mapped = await Promise.all(
        result.items.map(async (item) => {
          const displayName = memberDisplayName(item.nickname);
          const resolved = (item.avatarUrl || '').trim()
            ? await resolveUserAvatarSrc(item.avatarUrl)
            : '';
          return {
            ...item,
            displayName,
            avatarInitial: memberNameInitial(item.nickname),
            avatarSrc: isRealAvatarSrc(resolved) ? resolved : '',
            roleLabel: roleLabel(item.role),
            canChangeRole: canChangeRole(this.managedGroup, item),
            canRemove: !!this.managedGroup && canRemoveGroupMember(this.managedGroup, item, authStore.getState().user?.id || ''),
          };
        }),
      );
      if (!request.current()) return;
      if (reset) {
        this.memberCache = mapped;
      } else {
        const seen = new Set(this.memberCache.map((item) => item.userId));
        for (const row of mapped) {
          if (!seen.has(row.userId)) this.memberCache.push(row);
        }
      }
      this.totalCached = Number(result.total) || this.memberCache.length;
      this.nextPage = page + 1;
      const hasMore = this.memberCache.length < this.totalCached;
      this.setData({
        items: this.memberCache.slice(),
        page: result.page || page,
        hasMore,
        memberCount: this.totalCached || this.data.memberCount,
        error: '',
      });
      if (!reset && !hasMore && this.memberCache.length > 0) this.showEndReachedBubble();
    } catch (error) {
      if (!request.current()) return;
      if (reset) {
        this.setData({ items: [], page: 0, hasMore: false, error: errorText(error) });
      } else {
        this.setData({ error: errorText(error) });
      }
    } finally {
      if (request.current()) this.setData({ loading: false, loadingMore: false });
    }
  },
  openMemberActions(event: WechatMiniprogram.TouchEvent) {
    if (this.data.busy || !this.data.canManage || this.memberSessionVersion !== authStore.getSessionVersion()) return;
    const userId = String(event.currentTarget.dataset.userid || '');
    const member = this.data.items.find(item => item.userId === userId);
    if (!member) return;
    this.setData({ showMemberActions: true, memberActionTarget: member });
  },
  closeMemberActions() {
    this.setData({ showMemberActions: false, memberActionTarget: null });
  },
  viewSelectedMember() {
    const member = this.data.memberActionTarget;
    if (!member || this.memberSessionVersion !== authStore.getSessionVersion()) return;
    this.closeMemberActions();
    this.openMemberCheckinsById(member.userId, member.displayName);
  },
  async changeSelectedRole(event: WechatMiniprogram.TouchEvent) {
    const member = this.data.memberActionTarget;
    const group = this.managedGroup;
    if (!member || this.data.busy || !canChangeRole(group, member) ||
        this.memberSessionVersion !== authStore.getSessionVersion()) return;
    const transfer = event.currentTarget.dataset.action === 'transfer';
    const promote = member.role === 'MEMBER';
    const title = transfer ? '转让圈主' : promote ? '设为管理员' : '取消管理员';
    const name = '“' + member.displayName + '”';
    const content = transfer ? '确定将圈主转让给' + name + '吗？你将成为普通成员，失去圈主管理权限。'
      : promote ? '确定将' + name + '设为管理员吗？对方将可以编辑圈子、审核申请和移出普通成员。'
      : '确定取消' + name + '的管理员身份吗？对方将成为普通成员。';
    const request = beginPageRequest(this, 'changeRole', () => this.data.groupId);
    if (!request.current()) return;
    this.closeMemberActions();
    this.setData({ busy: true });
    try {
      const answer = await showModal({ title, content, confirmText: transfer ? '确认转让' : '确定',
        cancelText: '取消', ...(transfer ? { confirmColor: '#af354b' } : {}) });
      if (!answer.confirm || !request.current() || this.managedGroup !== group ||
          this.memberSessionVersion !== authStore.getSessionVersion() || !canChangeRole(group, member)) return;
      const change = transfer ? groupService.transferOwner : promote ? groupService.promoteAdmin : groupService.demoteAdmin;
      const result = await change(this.data.groupId, member.userId);
      if (!request.current()) return;
      if (transfer ? result.ownerId !== member.userId : result.role !== (promote ? 'ADMIN' : 'MEMBER')) {
        throw new AppError('操作结果未确认，请核对成员列表', 'UNKNOWN');
      }
      if (transfer) this.setData({ canManage: false });
      void showToast({ title: transfer ? '已转让圈主' : promote ? '已设为管理员' : '已取消管理员', icon: 'success' });
      await this.reload();
    } catch (error) {
      if (!request.current()) return;
      void showToast({ title: error instanceof AppError ? error.message : '操作结果未确认，请核对成员列表', icon: 'none' });
      await this.reload();
    } finally {
      if (request.current()) this.setData({ busy: false });
    }
  },
  async removeSelectedMember() {
    const member = this.data.memberActionTarget;
    if (!member) return;
    this.closeMemberActions();
    await this.removeMemberById(member.userId);
  },
  async removeMember(event: WechatMiniprogram.TouchEvent) {
    await this.removeMemberById(String(event.currentTarget.dataset.userid || ''));
  },
  async removeMemberById(userId: string) {
    if (this.data.busy || !this.data.canManage || this.memberSessionVersion !== authStore.getSessionVersion()) return;
    const member = this.data.items.find(item => item.userId === userId);
    const actorId = authStore.getState().user?.id || '';
    if (!this.managedGroup || !member || !canRemoveGroupMember(this.managedGroup, member, actorId)) return;
    const request = beginPageRequest(this, 'removeMember', () => this.data.groupId);
    if (!request.current()) return;
    this.setData({ busy: true, removingUserId: userId });
    try {
      const confirmation = await showModal({
        title: '移出圈子', content: `确定将“${member.displayName}”移出圈子吗？`,
        confirmText: '移出圈子', cancelText: '取消', confirmColor: '#af354b',
      });
      if (!request.current() || !confirmation.confirm) return;
      if (!this.data.canManage || !this.managedGroup || this.memberSessionVersion !== authStore.getSessionVersion() ||
          !canRemoveGroupMember(this.managedGroup, member, authStore.getState().user?.id || '')) return;
      const result = await groupService.removeMember(this.data.groupId, userId);
      if (!request.current()) return;
      if (result.memberStatus !== 'REMOVED') throw new AppError('移除结果未确认，请刷新列表后重试', 'UNKNOWN');
      void showToast({ title: '已移出圈子', icon: 'success' });
      await this.reload();
    } catch (error) {
      if (!request.current()) return;
      const message = error instanceof AppError && error.code === 'FORBIDDEN' ? '当前无权移除此成员，请刷新后重试'
        : error instanceof AppError && (error.code === 'RESOURCE_NOT_FOUND' || error.code === 'CONFLICT') ? '成员状态已变化，请刷新后重试'
        : error instanceof AppError ? error.message : '移除失败，请检查网络后重试';
      void showToast({ title: message, icon: 'none' });
      if (error instanceof AppError && ['FORBIDDEN', 'RESOURCE_NOT_FOUND', 'CONFLICT'].includes(String(error.code))) {
        await this.reload();
      }
    } finally {
      if (request.current()) this.setData({ busy: false, removingUserId: '' });
    }
  },
  openMemberCheckins(event: WechatMiniprogram.TouchEvent) {
    if (!this.data.canManage) return;
    const dataset = event.currentTarget.dataset as {
      userId?: string;
      userid?: string;
      nickname?: string;
    };
    const userId = String(dataset.userId || dataset.userid || '');
    this.openMemberCheckinsById(userId, dataset.nickname);
  },
  openMemberCheckinsById(userId: string, nickname?: string) {
    if (!this.data.canManage || !userId) return;
    const display = memberDisplayName(nickname);
    wx.navigateTo({
      url: `${ROUTES.memberCheckins}?groupId=${encodeURIComponent(this.data.groupId)}&userId=${encodeURIComponent(userId)}&nickname=${encodeURIComponent(display)}`,
    });
  },
  toggleAddMenu() {
    if (!this.data.canManage) return;
    if (this.data.showAddMenu) {
      this.closeAddMenu();
      return;
    }
    this.createSelectorQuery().select('.add-entry').boundingClientRect().exec((results) => {
      const anchor = results[0] as WechatMiniprogram.BoundingClientRectCallbackResult | null;
      if (!anchor || !this.data.canManage) return;
      const { windowWidth, windowHeight } = wx.getWindowInfo();
      const gap = 8;
      const menuHeight = 256 * windowWidth / 750;
      const right = Math.max(12, windowWidth - anchor.right);
      const vertical = windowHeight - anchor.bottom >= menuHeight + gap
        ? `top:${anchor.bottom + gap}px;bottom:auto;`
        : `top:auto;bottom:${Math.max(12, windowHeight - anchor.top + gap)}px;`;
      this.setData({
        addMenuStyle: `position:fixed;right:${right}px;${vertical}`,
        showAddMenu: true,
      });
    });
  },
  closeAddMenu() {
    if (!this.data.showAddMenu) return;
    this.setData({ showAddMenu: false });
  },
  openApplicationsSheet() {
    if (!this.data.canManage) return;
    this.setData({ showAddMenu: false, showApplicationsSheet: true });
    void this.loadApplications(true);
  },
  createInvite() {
    if (!this.data.canManage || !this.data.groupId) return;
    this.setData({ showAddMenu: false });
    wx.navigateTo({
      url: `${ROUTES.inviteCreate}?type=GROUP&id=${encodeURIComponent(this.data.groupId)}`,
    });
  },
  closeApplicationsSheet() {
    this.setData({ showApplicationsSheet: false });
  },
  preventMove() {},
  noop() {},
  async loadApplications(reset = false) {
    if (!this.data.canManage || !this.data.groupId) return;
    if (this.data.applicationsLoading) return;
    const page = reset ? 1 : this.data.applicationsPage + 1;
    if (!reset && !this.data.applicationsHasMore) return;
    this.setData({
      applicationsLoading: true,
      applicationsError: reset ? '' : this.data.applicationsError,
    });
    try {
      const result = await groupService.applications(this.data.groupId, page);
      const mapped = await Promise.all(
        result.items.map(async (item) => {
          const displayName = memberDisplayName(item.nickname);
          const resolved = (item.avatarUrl || '').trim()
            ? await resolveUserAvatarSrc(item.avatarUrl)
            : '';
          return {
            ...item,
            displayName,
            avatarInitial: memberNameInitial(item.nickname),
            avatarSrc: isRealAvatarSrc(resolved) ? resolved : '',
          };
        }),
      );
      const applications = page === 1 ? mapped : [...this.data.applications, ...mapped];
      this.setData({
        applications,
        applicationsPage: result.page || page,
        applicationsHasMore: page * result.pageSize < result.total,
        applicationsTotal: result.total || applications.length,
        applicationsError: '',
      });
    } catch (error) {
      if (page === 1) {
        this.setData({
          applications: [],
          applicationsPage: 0,
          applicationsHasMore: false,
          applicationsTotal: 0,
          applicationsError: errorText(error),
        });
      } else {
        this.setData({ applicationsError: errorText(error) });
      }
    } finally {
      this.setData({ applicationsLoading: false });
    }
  },
  reloadApplications() {
    void this.loadApplications(true);
  },
  moreApplications() {
    void this.loadApplications(false);
  },
  async review(event: WechatMiniprogram.TouchEvent) {
    if (this.data.busy || !this.data.canManage) return;
    const { id, decision } = event.currentTarget.dataset as {
      id?: string;
      decision?: 'approve' | 'reject';
    };
    if (!id || (decision !== 'approve' && decision !== 'reject')) return;
    this.setData({ busy: true, applicationsError: '' });
    try {
      await groupService.review(this.data.groupId, id, decision);
      await this.loadApplications(true);
      if (decision === 'approve') void this.reload();
    } catch (error) {
      this.setData({ applicationsError: errorText(error) });
      if (error instanceof AppError && error.code === 'CONFLICT') {
        void this.loadApplications(true);
      }
    } finally {
      this.setData({ busy: false });
    }
  },
});
