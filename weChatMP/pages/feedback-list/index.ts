import { ROUTES } from '../../constants/routes';
import {
  feedbackCategoryLabel,
  feedbackCopy,
  feedbackService,
  feedbackStatusLabel,
  mapFeedbackError,
  type FeedbackTicketSummary,
} from '../../services/feedback';

interface TicketRow extends FeedbackTicketSummary {
  categoryLabel: string;
  statusLabel: string;
  timeLabel: string;
}

function formatTime(iso?: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const m = `${date.getMonth() + 1}`.padStart(2, '0');
  const d = `${date.getDate()}`.padStart(2, '0');
  const hh = `${date.getHours()}`.padStart(2, '0');
  const mm = `${date.getMinutes()}`.padStart(2, '0');
  return `${m}-${d} ${hh}:${mm}`;
}

function toRow(row: FeedbackTicketSummary): TicketRow {
  return {
    ...row,
    categoryLabel: feedbackCategoryLabel(row.category),
    statusLabel: feedbackStatusLabel(row.status),
    timeLabel: formatTime(row.updatedAt || row.createdAt),
  };
}

Page({
  data: {
    title: feedbackCopy.listTitle as string,
    emptyLabel: feedbackCopy.emptyList as string,
    loading: true,
    loadingMore: false,
    error: '',
    items: [] as TicketRow[],
    page: 1,
    pageSize: 20,
    total: 0,
    hasMore: false,
  },

  onLoad() {
  },

  onShow() {
    void this.reload();
  },

  onPullDownRefresh() {
    void this.reload().finally(() => wx.stopPullDownRefresh());
  },

  async reload() {
    this.setData({ loading: true, error: '', page: 1 });
    try {
      const data = await feedbackService.list({ page: 1, pageSize: this.data.pageSize });
      const items = (data.items || []).map(toRow);
      this.setData({
        loading: false,
        items,
        page: 1,
        total: data.total || 0,
        hasMore: items.length < (data.total || 0),
      });
    } catch (error) {
      this.setData({ loading: false, error: mapFeedbackError(error) });
    }
  },

  async loadMore() {
    if (this.data.loadingMore || !this.data.hasMore) return;
    const next = this.data.page + 1;
    this.setData({ loadingMore: true });
    try {
      const data = await feedbackService.list({ page: next, pageSize: this.data.pageSize });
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
      this.setData({ loadingMore: false, error: mapFeedbackError(error) });
    }
  },

  openCreate() {
    wx.navigateTo({ url: ROUTES.feedbackCreate });
  },

  openDetail(event: WechatMiniprogram.TouchEvent) {
    const id = String(event.currentTarget.dataset.id || '');
    if (!id) return;
    wx.navigateTo({ url: `${ROUTES.feedbackDetail}?id=${encodeURIComponent(id)}` });
  },
});
