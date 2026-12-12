import { ROUTES } from '../../constants/routes';
import {
  canHandleTickets,
  feedbackCategoryLabel,
  feedbackPriorityLabel,
  feedbackStatusLabel,
  loadPlatformRoles,
  mapPlatformError,
  platformCopy,
  staffService,
  type FeedbackTicketSummary,
} from '../../services/platform';

interface TicketRow extends FeedbackTicketSummary {
  categoryLabel: string;
  statusLabel: string;
  priorityLabel: string;
}

const STATUS_FILTERS = [
  { value: '', label: '全部' },
  { value: 'OPEN', label: '待接单' },
  { value: 'IN_PROGRESS', label: '处理中' },
  { value: 'WAITING_USER', label: '待用户' },
  { value: 'RESOLVED', label: '已解决' },
  { value: 'CLOSED', label: '已关闭' },
];

function toRow(row: FeedbackTicketSummary): TicketRow {
  return {
    ...row,
    categoryLabel: feedbackCategoryLabel(row.category),
    statusLabel: feedbackStatusLabel(row.status),
    priorityLabel: feedbackPriorityLabel(row.priority),
  };
}

Page({
  data: {
    loading: true,
    loadingMore: false,
    error: '',
    emptyLabel: platformCopy.emptyTickets as string,
    statusFilters: STATUS_FILTERS,
    status: '',
    unassignedOnly: false,
    items: [] as TicketRow[],
    page: 1,
    pageSize: 20,
    total: 0,
    hasMore: false,
  },

  onLoad() {
  },

  onShow() {
    void this.guardAndLoad();
  },

  onPullDownRefresh() {
    void this.reload().finally(() => wx.stopPullDownRefresh());
  },

  async guardAndLoad() {
    try {
      const roles = await loadPlatformRoles();
      if (!canHandleTickets(roles)) {
        wx.showToast({ title: platformCopy.noPermission, icon: 'none' });
        wx.navigateBack({ fail: () => wx.redirectTo({ url: ROUTES.platformOps }) });
        return;
      }
      await this.reload();
    } catch (error) {
      this.setData({ loading: false, error: mapPlatformError(error) });
    }
  },

  async reload() {
    this.setData({ loading: true, error: '', page: 1 });
    try {
      const data = await staffService.listTickets({
        page: 1,
        pageSize: this.data.pageSize,
        status: this.data.status || undefined,
        unassignedOnly: this.data.unassignedOnly || undefined,
      });
      const items = (data.items || []).map(toRow);
      this.setData({
        loading: false,
        items,
        page: 1,
        total: data.total || 0,
        hasMore: items.length < (data.total || 0),
      });
    } catch (error) {
      this.setData({ loading: false, error: mapPlatformError(error) });
    }
  },

  onStatus(event: WechatMiniprogram.TouchEvent) {
    const status = String(event.currentTarget.dataset.value || '');
    this.setData({ status });
    void this.reload();
  },

  onToggleUnassigned() {
    this.setData({ unassignedOnly: !this.data.unassignedOnly });
    void this.reload();
  },

  async loadMore() {
    if (this.data.loadingMore || !this.data.hasMore) return;
    const next = this.data.page + 1;
    this.setData({ loadingMore: true });
    try {
      const data = await staffService.listTickets({
        page: next,
        pageSize: this.data.pageSize,
        status: this.data.status || undefined,
        unassignedOnly: this.data.unassignedOnly || undefined,
      });
      const more = (data.items || []).map(toRow);
      const items = this.data.items.concat(more);
      this.setData({
        loadingMore: false,
        items,
        page: next,
        total: data.total || 0,
        hasMore: items.length < (data.total || 0),
      });
    } catch (error) {
      this.setData({ loadingMore: false, error: mapPlatformError(error) });
    }
  },

  openDetail(event: WechatMiniprogram.TouchEvent) {
    const id = String(event.currentTarget.dataset.id || '');
    if (!id) return;
    wx.navigateTo({ url: `${ROUTES.platformTicketDetail}?id=${encodeURIComponent(id)}` });
  },
});
