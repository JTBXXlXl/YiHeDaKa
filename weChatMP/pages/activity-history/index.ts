import { ROUTES } from '../../constants/routes';
import { activityService, Activity, ActivityStatus } from '../../services/activities';
import { AppError } from '../../services/http';

const HISTORY_STATUSES: ActivityStatus[] = ['ENDED', 'ARCHIVED'];
const DEFAULT_PAGE_SIZE = 10;
const SEARCH_PAGE_SIZE = 50;

interface ActivityRow extends Activity {
  typeLabel: string;
  statusLabel: string;
}

function statusLabelOf(status: ActivityStatus): string {
  if (status === 'ENDED') return '已结束';
  if (status === 'ARCHIVED') return '已归档';
  if (status === 'PUBLISHED') return '进行中';
  if (status === 'DRAFT') return '已保存的草稿';
  return status;
}

function toRow(item: Activity): ActivityRow {
  return {
    ...item,
    typeLabel: item.type === 'CHECKIN' ? '打卡' : '签到',
    statusLabel: statusLabelOf(item.status),
  };
}

function mergeHistory(ended: Activity[], archived: Activity[], query: string): ActivityRow[] {
  const seen = new Set<string>();
  const merged: Activity[] = [];
  for (const item of [...ended, ...archived]) {
    if (!HISTORY_STATUSES.includes(item.status) || seen.has(item.id)) continue;
    if (query && !item.title.toLowerCase().includes(query.toLowerCase())) continue;
    seen.add(item.id);
    merged.push(item);
  }
  return merged
    .sort((a, b) => {
      const aTime = Date.parse(a.endAt || a.startAt || '') || 0;
      const bTime = Date.parse(b.endAt || b.startAt || '') || 0;
      return bTime - aTime;
    })
    .map(toRow);
}

Page({
  listRequestId: 0,
  data: {
    titleQuery: '',
    activities: [] as ActivityRow[],
    loading: false,
    error: '',
    page: 1,
    hasMore: false,
  },

  onShow() {
    void this.fetchPage(1);
  },

  onTitle(event: WechatMiniprogram.Input) {
    this.setData({ titleQuery: event.detail.value });
  },

  search() {
    void this.fetchPage(1);
  },

  more() {
    void this.fetchPage(this.data.page + 1);
  },

  async fetchPage(page: number) {
    if (page > 1 && this.data.loading) return;
    const requestId = ++this.listRequestId;
    this.setData({ loading: true, error: '' });
    try {
      const query = this.data.titleQuery.trim();
      // Backend list may not support title; filter client-side. Use a larger page when searching.
      const pageSize = query ? SEARCH_PAGE_SIZE : DEFAULT_PAGE_SIZE;
      const [ended, archived] = await Promise.all([
        activityService.list(page, 'ENDED', pageSize),
        activityService.list(page, 'ARCHIVED', pageSize),
      ]);
      if (requestId !== this.listRequestId) return;

      const pageItems = mergeHistory(ended.items, archived.items, query);
      const hasMore = page * ended.pageSize < ended.total || page * archived.pageSize < archived.total;

      this.setData({
        activities: page === 1 ? pageItems : [...this.data.activities, ...pageItems.filter((item) => !this.data.activities.some((row) => row.id === item.id))],
        page,
        hasMore,
      });
    } catch (error) {
      if (requestId === this.listRequestId) {
        this.setData({ error: error instanceof AppError ? error.message : '加载失败，请检查网络后重试' });
      }
    } finally {
      if (requestId === this.listRequestId) this.setData({ loading: false });
    }
  },

  openActivity(event: WechatMiniprogram.TouchEvent) {
    const id = event.currentTarget.dataset.id as string;
    wx.navigateTo({ url: `${ROUTES.activityDetail}?id=${encodeURIComponent(id)}` });
  },
});
