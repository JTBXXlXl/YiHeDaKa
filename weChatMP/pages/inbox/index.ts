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
    canOpen: Boolean(row.canOpen && row.submissionId),
    selected: false,
  };
}

Page({
  data: {
    loading: true,
    loadingMore: false,
    loadMoreError: '',
    error: '',
    items: [] as InboxRow[],
    page: 1,
    pageSize: 20,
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

  async reload() {
    this.setData({ loading: true, error: '', loadMoreError: '', page: 1 });
    try {
      const data = await inboxService.list(1, this.data.pageSize);
      const items = (data.items || []).map(toRow);
      const total = data.total || 0;
      const unreadCount = data.unreadCount || 0;
      this.setData({
        loading: false,
        items,
        page: 1,
        total,
        unreadCount,
        readCount: Math.max(0, total - unreadCount),
        hasMore: items.length < total,
        selectedIds: [],
      });
    } catch (error) {
      this.setData({ loading: false, error: mapInboxError(error) });
    }
  },

  async loadMore() {
    if (this.data.loading || this.data.loadingMore || !this.data.hasMore) return;
    const next = this.data.page + 1;
    this.setData({ loadingMore: true, loadMoreError: '' });
    try {
      const data = await inboxService.list(next, this.data.pageSize);
      const more = (data.items || []).map(toRow);
      const items = this.data.items.concat(more);
      const total = data.total || 0;
      const unreadCount = data.unreadCount || 0;
      this.setData({
        loadingMore: false,
        items,
        page: next,
        total,
        unreadCount,
        readCount: Math.max(0, total - unreadCount),
        hasMore: items.length < total,
        loadMoreError: '',
      });
    } catch (error) {
      this.setData({ loadingMore: false, loadMoreError: mapInboxError(error) });
    }
  },

  async markAllRead() {
    if (this.data.actionBusy || !this.data.unreadCount) return;
    this.setData({ actionBusy: true });
    try {
      await inboxService.markAllRead();
      this.setData({
        items: this.data.items.map((row) => ({ ...row, unread: false, readAt: row.readAt || new Date().toISOString() })),
        unreadCount: 0,
        readCount: this.data.total,
      });
    } catch (error) {
      wx.showToast({ title: mapInboxError(error), icon: 'none' });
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
      items: this.data.items.map((row) => row.id === id ? { ...row, selected: selected.has(id) } : row),
    });
  },

  deleteSelected() {
    const ids = [...this.data.selectedIds];
    if (!ids.length || this.data.deleting) return;
    wx.showModal({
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
      if (failed) wx.showToast({ title: `${failed} 条删除失败，请重试`, icon: 'none' });
    } catch (error) {
      wx.showToast({ title: mapInboxError(error), icon: 'none' });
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
    const wasUnread = this.data.items.some((row) => row.id === id && row.unread);
    try {
      if (wasUnread) {
        await inboxService.markRead(id);
        this.setData({
          items: this.data.items.map((row) =>
            row.id === id ? { ...row, unread: false, readAt: new Date().toISOString() } : row,
          ),
          unreadCount: Math.max(0, this.data.unreadCount - 1),
          readCount: Math.min(this.data.total, this.data.readCount + 1),
        });
      }
    } catch {
      // 已读失败不阻断跳转
    }
    if (kind === 'CONTENT_EDIT_NEEDS_EDIT' && row?.draftKind === 'PROFILE_EDIT' && row.targetId) {
      wx.navigateTo({ url: `${ROUTES.profileEdit}?draftId=${encodeURIComponent(row.targetId)}` });
      return;
    }
    if (canOpen === false || canOpen === 'false' || !submissionId) {
      wx.showToast({
        title: kind === 'REPORT_RESULT' ? inboxCopy.reportResult :
          (kind === 'COMMENT' || kind === 'REPLY' || kind === 'REVIEW' || kind === 'LIKE_SUMMARY')
            ? inboxCopy.closedTarget : inboxCopy.noDetail,
        icon: 'none',
      });
      return;
    }
    wx.navigateTo({
      url: `${ROUTES.checkinDetail}?id=${encodeURIComponent(submissionId)}`,
    });
  },
});
