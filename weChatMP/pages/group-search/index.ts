import { readTour, navigateTour, returnToTourStep } from '../../utils/onboarding';
import { ROUTES } from '../../constants/routes';
import { authStore } from '../../stores/auth';
import { AppError } from '../../services/http';
import {
  groupMembershipAction,
  groupService,
  mapGroupError,
  membershipActionLabel,
  type Group,
  type GroupMembershipAction,
} from '../../services/groups';
import { isCoverPlaceholder, resolvePreviewUrl } from '../../services/profile-media';
import { harvestSubscribeQuota } from '../../services/reminders';
import { beginPageRequest, pausePageRequests, resumePageRequests, disposePageRequests } from '../../utils/page-requests';

interface SearchRow extends Group {
  coverUrl: string;
  isPlaceholder: boolean;
  nameInitial: string;
  tagList: string[];
  descText: string;
  action: GroupMembershipAction;
  actionLabel: string;
  actionChipLabel: string;
  showAction: boolean;
  ownerLabel: string;
  ownerInitial: string;
  ownerAvatarUrl: string;
}

function errorText(error: unknown): string {
  if (error instanceof AppError) {
    if (error.code === 'UNAUTHORIZED' || error.code === 'SESSION_INVALID') return '请先登录';
    return mapGroupError(error);
  }
  return '搜索失败，请检查网络后重试';
}

function nameInitial(name: string): string {
  const text = (name || '').trim();
  return text ? text.slice(0, 1) : '圈';
}

function actionChipLabel(action: GroupMembershipAction): string {
  if (action === 'pending') return '撤销申请';
  return membershipActionLabel(action);
}

function noticeKindOf(text: string): 'ok' | 'error' {
  if (!text) return 'ok';
  if (text.indexOf('失败') >= 0 || text.indexOf('请') === 0 || text.indexOf('不可') >= 0) {
    return 'error';
  }
  return 'ok';
}

Page({
  reloadOnShow: false,
  onShow() {
    resumePageRequests(this);
    returnToTourStep(1);
    if (this.reloadOnShow) { this.reloadOnShow = false; void this.fetch(1); }
  },
  onHide() { this.reloadOnShow = this.data.loading; pausePageRequests(this); },
  onUnload() { disposePageRequests(this); },
  data: {
    q: '',
    loading: false,
    error: '',
    notice: '',
    noticeKind: 'ok' as 'ok' | 'error',
    items: [] as SearchRow[],
    page: 1,
    hasMore: false,
    busyId: '',
    searched: false,
    resultHint: '遇见同频的阅读者',
    inputFocus: false,
  },

  onLoad(query: Record<string, string | undefined>) {
    const initial = (query.q || '').trim();
    if (initial) {
      this.setData({ q: initial, inputFocus: false });
      void this.fetch(1);
      return;
    }
    this.setData({ inputFocus: readTour()?.status !== 'ACTIVE' });
    void this.fetch(1);
  },

  onQuery(event: WechatMiniprogram.Input) {
    this.setData({ q: event.detail.value, notice: '' });
  },

  async search() {
    await this.fetch(1);
  },

  async more() {
    if (!this.data.hasMore || this.data.loading) return;
    await this.fetch(this.data.page + 1);
  },

  async fetch(page: number) {
    const run = beginPageRequest(this, 'search', () => this.data.q.trim());
    this.setData({ loading: true, error: '', notice: '' });
    try {
      const keyword = this.data.q.trim();
      const result = await (authStore.getState().isAuthenticated
        ? groupService.search(keyword, page, 20)
        : groupService.discover(keyword, page, 20));
      if (!run.current()) return;
      const rows = result.items.map((item) => {
          const action = groupMembershipAction(item);
          const coverUrl = item.coverUrl || '';
          const ownerLabel = (item.ownerNickname || '').trim() || '圈主';
          const showAction = action === 'join' || action === 'apply' || action === 'pending';
          return {
            ...item,
            coverUrl,
            isPlaceholder: isCoverPlaceholder(coverUrl),
            nameInitial: nameInitial(item.name),
            tagList: (item.tags || []).slice(0, 3),
            descText: (item.description || '').trim(),
            action,
            actionLabel: membershipActionLabel(action),
            actionChipLabel: actionChipLabel(action),
            showAction,
            ownerLabel,
            ownerInitial: nameInitial(ownerLabel),
            ownerAvatarUrl: (item.ownerAvatarUrl || '').trim(),
          } as SearchRow;
        });
      const total = result.total || 0;
      const hint = keyword
        ? total > 0
          ? `找到 ${total} 个相关圈子`
          : '换个词再试试'
        : total > 0
          ? `当前可发现 ${total} 个圈子`
          : '遇见同频的阅读者';
      this.setData({
        items: page === 1 ? rows : [...this.data.items, ...rows],
        page,
        hasMore: page * result.pageSize < total,
        searched: true,
        resultHint: hint,
      });
      const offset = page === 1 ? 0 : this.data.items.length - rows.length;
      rows.forEach((item, position) => {
        if (item.coverUrl || !authStore.getState().isAuthenticated || !item.coverFileId) return;
        void resolvePreviewUrl(item.coverFileId).then(coverUrl => {
          const index = offset + position;
          if (!run.current() || this.data.items[index]?.id !== item.id) return;
          this.setData({ [`items[${index}].coverUrl`]: coverUrl,
            [`items[${index}].isPlaceholder`]: isCoverPlaceholder(coverUrl) });
        }).catch(() => { /* Text remains available when an optional cover fails. */ });
      });
    } catch (error) {
      if (!run.current()) return;
      const guestUnauthorized = !authStore.getState().isAuthenticated && error instanceof AppError &&
        (error.code === 'UNAUTHORIZED' || error.code === 'SESSION_INVALID');
      this.setData({
        error: guestUnauthorized ? '圈子浏览服务暂未开放，请稍后重试' : errorText(error),
        searched: true,
        resultHint: '暂时无法完成搜索',
      });
    } finally {
      if (run.current()) this.setData({ loading: false });
    }
  },

  onTourTarget() {
    const id = this.data.items[0]?.id;
    if (!id) return;
    navigateTour(`${ROUTES.groupDetail}?id=${encodeURIComponent(id)}`, 1, () => this.selectComponent('#visitorTour')?.release());
  },

  openGroup(event: WechatMiniprogram.TouchEvent) {
    const id = event.currentTarget.dataset.id as string;
    if (id) wx.navigateTo({ url: `${ROUTES.groupDetail}?id=${encodeURIComponent(id)}` });
  },

  async onAction(event: WechatMiniprogram.TouchEvent) {
    const id = event.currentTarget.dataset.id as string;
    const action = event.currentTarget.dataset.action as GroupMembershipAction;
    if (!id || this.data.busyId) return;
    if (!authStore.getState().isAuthenticated) {
      wx.navigateTo({ url: ROUTES.login });
      return;
    }
    if (action === 'enter') {
      wx.navigateTo({ url: `${ROUTES.groupDetail}?id=${encodeURIComponent(id)}` });
      return;
    }
    if (action === 'pending') {
      const version = authStore.getSessionVersion();
      const applicationId = this.data.items.find(item => item.id === id)?.applicationId;
      this.setData({ busyId: id, notice: '', noticeKind: 'ok' });
      try {
        await groupService.withdrawPending(id, applicationId);
        if (!authStore.isCurrentSession(version)) return;
        await this.fetch(1);
        if (!authStore.isCurrentSession(version)) return;
        const notice = '已撤销申请';
        this.setData({ notice, noticeKind: noticeKindOf(notice) });
      } catch (error) {
        if (!authStore.isCurrentSession(version)) return;
        if (error instanceof AppError && (error.code === 'CONFLICT' || error.code === 'RESOURCE_NOT_FOUND')) {
          await this.fetch(1);
          if (!authStore.isCurrentSession(version)) return;
        }
        const notice = errorText(error);
        this.setData({ notice, noticeKind: 'error' });
      } finally {
        this.setData({ busyId: '' });
      }
      return;
    }
    if (action !== 'join' && action !== 'apply') return;
    this.setData({ busyId: id, notice: '', noticeKind: 'ok' });
    try {
      await harvestSubscribeQuota();
      const result = await groupService.apply(id);
      const notice = result.status === 'PENDING' ? '申请已提交，等待审核' : '已加入圈子';
      this.setData({ notice, noticeKind: noticeKindOf(notice) });
      await this.fetch(1);
    } catch (error) {
      const notice = errorText(error);
      this.setData({ notice, noticeKind: noticeKindOf(notice) });
    } finally {
      this.setData({ busyId: '' });
    }
  },
});
