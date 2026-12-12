import { AppError } from '../../services/http';
import {
  canReviewMakeup,
  canSubmitMakeup,
  MAKEUP_STATUS_LABELS,
  MAKEUP_STATUS_SHORT_LABELS,
  makeupService,
  mapMakeupError,
  validateRejectComment,
  type MakeupRequest,
  type MakeupRequestStatus,
} from '../../services/makeup';
import { ROUTES } from '../../constants/routes';

interface ListItem extends MakeupRequest {
  statusLabel: string;
  expiresAtLabel: string;
  canReview: boolean;
  canSubmit: boolean;
  draftComment: string;
  reviewCommentLabel: string;
}

const FILTERS: Array<{ label: string; value: '' | MakeupRequestStatus }> = [
  { label: '全部', value: '' },
  { label: '待圈主审', value: 'PENDING' },
  { label: '待补交', value: 'APPROVED' },
  { label: '已完成', value: 'COMPLETED' },
  { label: '已驳回', value: 'REJECTED' },
  { label: '已过期', value: 'EXPIRED' },
];

function formatTime(value: string): string {
  const ts = Date.parse(value);
  if (!Number.isFinite(ts)) return value || '-';
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function toItem(row: MakeupRequest, commentMap: Record<string, string>): ListItem {
  const status = row.status as MakeupRequestStatus;
  const short = MAKEUP_STATUS_SHORT_LABELS[status] || status;
  const full = MAKEUP_STATUS_LABELS[status] || status;
  return {
    ...row,
    statusLabel: status === 'PENDING' ? full : short,
    expiresAtLabel: formatTime(row.expiresAt),
    canReview: canReviewMakeup(status),
    canSubmit: canSubmitMakeup(status),
    draftComment: commentMap[row.id] || '',
    reviewCommentLabel:
      status === 'REJECTED' && row.reviewComment
        ? `圈主/创建者评语：${row.reviewComment}`
        : row.reviewComment
          ? `审批意见：${row.reviewComment}`
          : '',
  };
}

Page({
  data: {
    mode: 'mine' as 'mine' | 'activity',
    activityId: '',
    loading: true,
    loadingMore: false,
    error: '',
    notice: '',
    busyId: '',
    statusFilter: '' as '' | MakeupRequestStatus,
    filters: FILTERS,
    items: [] as ListItem[],
    page: 1,
    pageSize: 20,
    total: 0,
    hasMore: false,
    comments: {} as Record<string, string>,
  },

  onLoad(options: { mode?: string; activityId?: string }) {
    const mode = options.mode === 'activity' ? 'activity' : 'mine';
    this.setData({
      mode,
      activityId: options.activityId || '',
    });
    if (mode === 'activity' && !options.activityId) {
      this.setData({ loading: false, error: '缺少活动 ID' });
      return;
    }
    void this.reload();
  },

  onPullDownRefresh() {
    void this.reload().finally(() => wx.stopPullDownRefresh());
  },

  onShow() {
    if (!this.data.loading && (this.data.mode === 'mine' || this.data.activityId)) {
      void this.reload();
    }
  },

  reload() {
    this.setData({ page: 1, items: [], hasMore: false });
    return this.fetchPage(true);
  },

  loadMore() {
    if (!this.data.hasMore || this.data.loadingMore) return;
    this.setData({ page: this.data.page + 1 });
    void this.fetchPage(false);
  },

  async fetchPage(reset: boolean) {
    this.setData({
      loading: reset,
      loadingMore: !reset,
      error: reset ? '' : this.data.error,
      notice: '',
    });
    try {
      const query = {
        page: this.data.page,
        pageSize: this.data.pageSize,
        ...(this.data.statusFilter ? { status: this.data.statusFilter } : {}),
      };
      const page =
        this.data.mode === 'activity'
          ? await makeupService.listActivity(this.data.activityId, query)
          : await makeupService.listMine(query);
      const mapped = page.items.map((item) => toItem(item, this.data.comments));
      const items = reset ? mapped : [...this.data.items, ...mapped];
      this.setData({
        items,
        total: page.total,
        page: page.page,
        hasMore: items.length < page.total,
      });
    } catch (error) {
      this.setData({
        error: error instanceof AppError ? mapMakeupError(error) : '加载失败，请检查网络后重试',
      });
    } finally {
      this.setData({ loading: false, loadingMore: false });
    }
  },

  onFilter(event: WechatMiniprogram.TouchEvent) {
    const value = (event.currentTarget.dataset.value || '') as '' | MakeupRequestStatus;
    if (value === this.data.statusFilter) return;
    this.setData({ statusFilter: value });
    void this.reload();
  },

  onComment(event: WechatMiniprogram.Input) {
    const id = String(event.currentTarget.dataset.id || '');
    if (!id) return;
    const comments = { ...this.data.comments, [id]: event.detail.value };
    const items = this.data.items.map((item) =>
      item.id === id ? { ...item, draftComment: event.detail.value } : item,
    );
    this.setData({ comments, items });
  },

  async onApprove(event: WechatMiniprogram.TouchEvent) {
    const id = String(event.currentTarget.dataset.id || '');
    if (!id || this.data.busyId) return;
    const item = this.data.items.find((row) => row.id === id);
    if (!item || !item.canReview) return;
    this.setData({ busyId: id, notice: '' });
    try {
      const comment = (item.draftComment || '').trim();
      const updated = await makeupService.approve(id, comment ? { comment } : {});
      this.replaceItem(updated);
      wx.showToast({ title: '已通过', icon: 'success' });
    } catch (error) {
      this.setData({ notice: mapMakeupError(error) });
    } finally {
      this.setData({ busyId: '' });
    }
  },

  async onReject(event: WechatMiniprogram.TouchEvent) {
    const id = String(event.currentTarget.dataset.id || '');
    if (!id || this.data.busyId) return;
    const item = this.data.items.find((row) => row.id === id);
    if (!item || !item.canReview) return;
    const invalid = validateRejectComment(item.draftComment || '');
    if (invalid) {
      this.setData({ notice: invalid });
      return;
    }
    this.setData({ busyId: id, notice: '' });
    try {
      const updated = await makeupService.reject(id, { comment: item.draftComment.trim() });
      this.replaceItem(updated);
      wx.showToast({ title: '已驳回', icon: 'success' });
    } catch (error) {
      this.setData({ notice: mapMakeupError(error) });
    } finally {
      this.setData({ busyId: '' });
    }
  },

  replaceItem(row: MakeupRequest) {
    const mapped = toItem(row, this.data.comments);
    const items = this.data.items.map((item) => (item.id === row.id ? mapped : item));
    this.setData({ items });
  },

  openSubmit(event: WechatMiniprogram.TouchEvent) {
    const id = String(event.currentTarget.dataset.id || '');
    const activityId = String(event.currentTarget.dataset.activity || '');
    if (!id || !activityId) return;
    wx.navigateTo({
      url: `${ROUTES.makeupSubmit}?requestId=${encodeURIComponent(id)}&activityId=${encodeURIComponent(activityId)}`,
    });
  },
});
