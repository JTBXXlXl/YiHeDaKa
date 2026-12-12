import { ROUTES } from '../../constants/routes';
import { AppError } from '../../services/http';
import {
  canManageGroup,
  canViewMembers,
  groupService,
  memberDisplayName,
  memberNameInitial,
  type GroupApplication,
  type GroupMember,
} from '../../services/groups';
import { resolveUserAvatarSrc } from '../../services/profile-media';

const PAGE_SIZE = 5;

interface MemberRow extends GroupMember {
  displayName: string;
  avatarInitial: string;
  avatarSrc: string;
  roleLabel: string;
}

interface ApplicationRow extends GroupApplication {
  displayName: string;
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
  data: {
    groupId: '',
    groupName: '',
    canManage: false,
    memberCount: 0,
    loading: true,
    error: '',
    items: [] as MemberRow[],
    page: 1,
    hasMore: false,
    showAddMenu: false,
    showApplicationsSheet: false,
    showEndBubble: false,
    applications: [] as ApplicationRow[],
    applicationsPage: 1,
    applicationsHasMore: false,
    applicationsLoading: false,
    applicationsError: '',
    applicationsTotal: 0,
    busy: false,
  },
  endBubbleTimer: 0 as number,
  onLoad(options: { groupId?: string }) {
    this.setData({ groupId: options.groupId || '' });
  },
  onUnload() {
    if (this.endBubbleTimer) clearTimeout(this.endBubbleTimer);
  },
  onHide() {
    if (this.endBubbleTimer) clearTimeout(this.endBubbleTimer);
    if (this.data.showEndBubble) this.setData({ showEndBubble: false });
  },
  onShow() {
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
    if (this.data.loading) return;
    if (!this.data.hasMore) {
      if (this.data.items.length > 0) this.showEndReachedBubble();
      return;
    }
    void this.fetch(this.data.page + 1);
  },
  async reload() {
    await this.fetch(1);
  },
  async fetch(page: number) {
    if (!this.data.groupId) {
      this.setData({ loading: false, error: '缺少圈子 ID' });
      return;
    }
    this.setData({ loading: true, error: page === 1 ? '' : this.data.error });
    try {
      if (page === 1) {
        const group = await groupService.get(this.data.groupId);
        if (!canViewMembers(group)) {
          this.setData({
            loading: false,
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
        const groupName = group.name || '';
        this.setData({
          canManage,
          groupName,
          memberCount: group.memberCount || 0,
        });
        wx.setNavigationBarTitle({ title: '圈子成员' });
        if (canManage) void this.loadApplications(true);
      }
      const result = await groupService.members(this.data.groupId, page, { pageSize: PAGE_SIZE });
      const mapped = await Promise.all(
        result.items.map(async (item) => {
          const displayName = memberDisplayName(item.nickname);
          const avatarSrc = (item.avatarUrl || '').trim()
            ? await resolveUserAvatarSrc(item.avatarUrl)
            : '';
          return {
            ...item,
            displayName,
            avatarInitial: memberNameInitial(item.nickname),
            avatarSrc,
            roleLabel: roleLabel(item.role),
          };
        }),
      );
      const items = page === 1 ? mapped : [...this.data.items, ...mapped];
      const hasMore = items.length < (result.total || 0);
      this.setData({
        items,
        page: result.page || page,
        hasMore,
        error: '',
      });
      if (page > 1 && !hasMore && items.length > 0) this.showEndReachedBubble();
    } catch (error) {
      if (page === 1) {
        this.setData({ items: [], page: 0, hasMore: false, error: errorText(error) });
      } else {
        this.setData({ error: errorText(error) });
      }
    } finally {
      this.setData({ loading: false });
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
    if (!userId) return;
    const display = memberDisplayName(dataset.nickname);
    wx.navigateTo({
      url: `${ROUTES.memberCheckins}?groupId=${encodeURIComponent(this.data.groupId)}&userId=${encodeURIComponent(userId)}&nickname=${encodeURIComponent(display)}`,
    });
  },
  toggleAddMenu() {
    if (!this.data.canManage) return;
    this.setData({ showAddMenu: !this.data.showAddMenu });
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
      const mapped = result.items.map((item) => ({
        ...item,
        displayName: memberDisplayName(item.nickname),
      }));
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
      if (decision === 'approve') void this.fetch(1);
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
