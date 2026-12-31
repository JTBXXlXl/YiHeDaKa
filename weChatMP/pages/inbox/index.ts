import { showModal, showToast } from '../../utils/ui-overlay';
import { ROUTES } from '../../constants/routes';
import {
  formatInboxTime,
  inboxCopy,
  inboxKindLabel,
  inboxMessageSummary,
  inboxService,
  mapInboxError,
  type InboxMessage,
} from '../../services/inbox';

const PAGE_SIZE = 8;

interface InboxRow extends InboxMessage {
  kindLabel: string;
  summary: string;
  timeLabel: string;
  unread: boolean;
  canOpen: boolean;
  selected: boolean;
}

function toRow(row: InboxMessage): InboxRow {
  const summary = inboxMessageSummary(row);
  const isInteraction = ['LIKE_SUMMARY', 'COMMENT', 'REPLY', 'REVIEW'].includes(String(row.kind).toUpperCase());
  return {
    ...row,
    kindLabel: isInteraction ? summary : inboxKindLabel(row.kind),
    summary: isInteraction ? '' : summary,
    timeLabel: formatInboxTime(row.createdAt),
    unread: !row.readAt,
    canOpen: Boolean(row.canOpen && (row.submissionId || (row.kind.startsWith('GROUP_') && row.targetId))),
    selected: false,
  };
}

Page({
  /** 已加载站内信缓存，避免重复请求同一页 */
  inboxCache: [] as InboxRow[],
  nextPage: 1,
  totalCached: 0,
  unreadCached: 0,

  data: {
    loading: true,
    loadingMore: false,
    loadMoreError: '',
    error: '',
    items: [] as InboxRow[],
    page: 1,
    total: 0,
    unreadCount: 0,
    readCount: 0,
    actionBusy: false,
    selecting: false,
    selectedIds: [] as string[],
    deleting: false,
    hasMore: false,
    emptyLabel: inboxCopy.empty as string,
  },

  onShow() {
    void this.reload();
  },

  onPullDownRefresh() {
    void this.reload().finally(() => wx.stopPullDownRefresh());
  },

  onReachBottom() {
    if (this.data.loading || this.data.loadingMore || this.data.selecting) return;
    if (!this.data.hasMore && !this.data.loadMoreError) return;
    void this.fetchPage(false);
  },

  retryLoadMore() {
    if (this.data.loadingMore) return;
    void this.fetchPage(false);
  },

  async reload() {
    this.inboxCache = [];
    this.nextPage = 1;
    this.totalCached = 0;
    this.unreadCached = 0;
    await this.fetchPage(true);
  },

  async fetchPage(reset: boolean) {
    if (!reset && this.data.loadingMore) return;
    if (!reset && !this.data.hasMore && !this.data.loadMoreError) return;

    const page = reset ? 1 : this.nextPage;
    const needed = page * PAGE_SIZE;
    if (!reset && this.inboxCache.length >= needed) {
      this.nextPage = page + 1;
      this.setData({
        items: this.inboxCache.slice(0, needed),
        page,
        hasMore: needed < this.totalCached,
        total: this.totalCached,
        unreadCount: this.unreadCached,
        readCount: Math.max(0, this.totalCached - this.unreadCached),
      });
      return;
    }

    this.setData({
      loading: reset && this.inboxCache.length === 0,
      loadingMore: !reset,
      error: reset ? '' : this.data.error,
      loadMoreError: '',
    });
    try {
      const data = await inboxService.list(page, PAGE_SIZE);
      const rows = (data.items || []).map(toRow);
      if (reset) {
        this.inboxCache = rows;
      } else {
        const seen = new Set(this.inboxCache.map((item) => item.id));
        for (const row of rows) {
          if (!seen.has(row.id)) this.inboxCache.push(row);
        }
      }
      this.totalCached = Number(data.total) || this.inboxCache.length;
      this.unreadCached = Number(data.unreadCount) || 0;
      this.nextPage = page + 1;
      const selected = new Set(this.data.selectedIds);
      const items = this.inboxCache.map((row) => ({
        ...row,
        selected: selected.has(row.id),
      }));
      this.setData({
        items,
        page,
        total: this.totalCached,
        unreadCount: this.unreadCached,
        readCount: Math.max(0, this.totalCached - this.unreadCached),
        hasMore: this.inboxCache.length < this.totalCached,
        selectedIds: reset ? [] : this.data.selectedIds,
        loadMoreError: '',
        error: '',
      });
    } catch (error) {
      if (reset) {
        this.setData({ error: mapInboxError(error), items: [], hasMore: false });
      } else {
        this.setData({ loadMoreError: mapInboxError(error) });
      }
    } finally {
      this.setData({ loading: false, loadingMore: false });
    }
  },

  async markAllRead() {
    if (this.data.actionBusy || !this.data.unreadCount) return;
    this.setData({ actionBusy: true });
    try {
      await inboxService.markAllRead();
      this.inboxCache = this.inboxCache.map((row) => ({
        ...row,
        unread: false,
        readAt: row.readAt || new Date().toISOString(),
      }));
      this.unreadCached = 0;
      this.setData({
        items: this.data.items.map((row) => ({ ...row, unread: false, readAt: row.readAt || new Date().toISOString() })),
        unreadCount: 0,
        readCount: this.data.total,
      });
    } catch (error) {
      showToast({ title: mapInboxError(error), icon: 'none' });
    } finally {
      this.setData({ actionBusy: false });
    }
  },

  toggleSelectionMode() {
    if (this.data.deleting) return;
    this.setData({ selecting: !this.data.selecting, selectedIds: [], items: this.data.items.map((row) => ({ ...row, selected: false })) });
  },

  toggleSelected(event: WechatMiniprogram.TouchEvent) {
    const id = String(event.currentTarget.dataset.id || '');
    if (!id || this.data.deleting) return;
    const selected = new Set(this.data.selectedIds);
    if (selected.has(id)) selected.delete(id);
    else selected.add(id);
    this.setData({
      selectedIds: [...selected],
      items: this.data.items.map((row) => (row.id === id ? { ...row, selected: selected.has(id) } : row)),
    });
  },

  deleteSelected() {
    const ids = [...this.data.selectedIds];
    if (!ids.length || this.data.deleting) return;
    showModal({
      title: '删除站内信',
      content: `确定删除选中的 ${ids.length} 条站内信吗？删除后无法恢复。`,
      confirmText: '删除',
      confirmColor: '#e53935',
      success: (result) => {
        if (result.confirm) void this.confirmDeleteSelected(ids);
      },
    });
  },

  async confirmDeleteSelected(ids: string[]) {
    if (this.data.deleting) return;
    this.setData({ deleting: true });
    let failed = 0;
    try {
      for (const id of ids) {
        try {
          await inboxService.delete(id);
        } catch {
          failed++;
        }
      }
      await this.reload();
      this.setData({ selecting: false });
      if (failed) showToast({ title: `${failed} 条删除失败，请重试`, icon: 'none' });
    } catch (error) {
      showToast({ title: mapInboxError(error), icon: 'none' });
    } finally {
      this.setData({ deleting: false });
    }
  },

  async onOpen(event: WechatMiniprogram.TouchEvent) {
    const id = String(event.currentTarget.dataset.id || '');
    const submissionId = String(event.currentTarget.dataset.submission || '');
    const kind = String(event.currentTarget.dataset.kind || '');
    const canOpen = event.currentTarget.dataset.canopen;
    const row = this.data.items.find((item) => item.id === id);
    if (!id) return;
    if (this.data.selecting) {
      this.toggleSelected(event);
      return;
    }
    const wasUnread = this.data.items.some((item) => item.id === id && item.unread);
    try {
      if (wasUnread) {
        await inboxService.markRead(id);
        this.inboxCache = this.inboxCache.map((item) =>
          item.id === id ? { ...item, unread: false, readAt: new Date().toISOString() } : item,
        );
        this.unreadCached = Math.max(0, this.unreadCached - 1);
        this.setData({
          items: this.data.items.map((item) =>
            item.id === id ? { ...item, unread: false, readAt: new Date().toISOString() } : item,
          ),
          unreadCount: Math.max(0, this.data.unreadCount - 1),
          readCount: Math.min(this.data.total, this.data.readCount + 1),
        });
      }
    } catch {
      // 已读失败不阻断跳转
    }
    if (row?.kind.startsWith('GROUP_') && row.canOpen && row.targetId) {
      const route = row.kind === 'GROUP_ACTIVITY' ? ROUTES.activityDetail : ROUTES.groupDetail;
      wx.navigateTo({ url: route + '?id=' + encodeURIComponent(row.targetId) });
      return;
    }
    if (kind === 'CONTENT_EDIT_NEEDS_EDIT' && row?.draftKind === 'PROFILE_EDIT' && row.targetId) {
      wx.navigateTo({ url: `${ROUTES.profileEdit}?draftId=${encodeURIComponent(row.targetId)}` });
      return;
    }
    if (canOpen === false || canOpen === 'false' || !submissionId) {
      showToast({
        title:
          kind === 'REPORT_RESULT'
            ? inboxCopy.reportResult
            : kind === 'COMMENT' || kind === 'REPLY' || kind === 'REVIEW' || kind === 'LIKE_SUMMARY'
              ? inboxCopy.closedTarget
              : inboxCopy.noDetail,
        icon: 'none',
      });
      return;
    }
    wx.navigateTo({
      url: `${ROUTES.checkinDetail}?id=${encodeURIComponent(submissionId)}`,
    });
  },
});
