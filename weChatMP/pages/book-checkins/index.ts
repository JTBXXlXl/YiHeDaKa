import { ROUTES } from '../../constants/routes';
import {
  checkinHistoryService,
  formatHistoryTime,
  historyAudioBadge,
  statusLabel,
  type HistoryRecord,
} from '../../services/checkin-history';
import { AppError } from '../../services/http';

type BookCheckinRow = HistoryRecord & {
  statusLabel: string;
  timeLabel: string;
  audioBadge: string;
};

function mapHistoryError(error: unknown): string {
  if (error instanceof AppError) {
    if (error.code === 'UNAUTHORIZED') return '请先登录后查看';
    return error.message || '暂时无法加载打卡记录';
  }
  return '暂时无法加载打卡记录';
}

Page({
  data: {
    bookId: '',
    bookTitle: '',
    loading: true,
    listLoading: false,
    error: '',
    items: [] as BookCheckinRow[],
    dayPage: 0,
    hasMore: false,
  },

  dayCursor: 0,
  dayDates: [] as string[],
  daysExhausted: false,

  onLoad(options: { bookId?: string; title?: string }) {
    const bookId = options.bookId || '';
    const bookTitle = options.title ? decodeURIComponent(options.title) : '';
    this.setData({ bookId, bookTitle });
  },

  onShow() {
    if (!this.data.bookId) {
      this.setData({ loading: false, error: '缺少书本 ID' });
      return;
    }
    void this.reload();
  },

  reload() {
    this.dayCursor = 0;
    this.dayDates = [];
    this.daysExhausted = false;
    this.setData({ items: [], dayPage: 0, hasMore: false, error: '', loading: true });
    void this.collectMore(true);
  },

  more() {
    if (this.data.listLoading || !this.data.hasMore) return;
    void this.collectMore(false);
  },

  async ensureDayDates() {
    if (this.dayCursor < this.dayDates.length || this.daysExhausted) return;
    const page = this.data.dayPage + 1;
    const result = await checkinHistoryService.days({
      scope: 'OWN',
      page,
      pageSize: 20,
    });
    this.dayDates = this.dayDates.concat((result.items || []).map((day) => day.date));
    this.daysExhausted = !result.hasMore || !(result.items || []).length;
    this.setData({ dayPage: result.page });
  },

  async collectMore(initial: boolean) {
    if (!this.data.bookId) return;
    this.setData({
      listLoading: true,
      error: '',
      loading: initial ? true : this.data.loading,
    });
    try {
      const bookId = this.data.bookId;
      const batch: BookCheckinRow[] = [];
      let guard = 0;
      while (batch.length < 20 && guard < 40) {
        guard += 1;
        await this.ensureDayDates();
        if (this.dayCursor >= this.dayDates.length) break;
        const date = this.dayDates[this.dayCursor];
        this.dayCursor += 1;
        let page = 1;
        let hasMoreRecords = true;
        while (hasMoreRecords) {
          const result = await checkinHistoryService.day(date, {
            scope: 'OWN',
            page,
            pageSize: 50,
          });
          const matched = (result.items || [])
            .filter((item) => item.bookId === bookId)
            .map((item) => ({
              ...item,
              statusLabel: statusLabel(item.status),
              timeLabel: formatHistoryTime(item.submittedAt),
              audioBadge: historyAudioBadge(item.audio),
            }));
          batch.push(...matched);
          hasMoreRecords = page * result.pageSize < result.total;
          page += 1;
          if (batch.length >= 20) break;
        }
      }
      const items = initial ? batch : this.data.items.concat(batch);
      const hasMore = !this.daysExhausted || this.dayCursor < this.dayDates.length;
      this.setData({ items, hasMore, loading: false });
    } catch (error) {
      this.setData({ error: mapHistoryError(error), loading: false });
    } finally {
      this.setData({ listLoading: false, loading: false });
    }
  },

  openDetail(event: WechatMiniprogram.TouchEvent) {
    const id = (event.currentTarget.dataset as { id?: string }).id;
    if (!id) return;
    wx.navigateTo({ url: `${ROUTES.checkinDetail}?id=${encodeURIComponent(id)}` });
  },
});
