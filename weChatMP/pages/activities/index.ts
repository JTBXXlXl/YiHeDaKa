import { ROUTES } from '../../constants/routes';
import { activityService, participationListHint, Activity } from '../../services/activities';
import { AppError } from '../../services/http';

type ActivityRow = Activity & { participationHint: string };

Page({
  listRequestId: 0,
  data: {
    activities: [] as ActivityRow[],
    loading: false,
    error: '',
    page: 1,
    hasMore: false,
  },

  onShow() {
    void this.load();
  },

  async load() {
    await this.fetchPage(1);
  },
  async more() {
    await this.fetchPage(this.data.page + 1);
  },
  async fetchPage(page: number) {
    if (page > 1 && this.data.loading) return;
    const requestId = ++this.listRequestId;
    this.setData({ loading: true, error: '' });
    try {
      const result = await activityService.list(page, 'PUBLISHED');
      if (requestId !== this.listRequestId) return;
      const mapped = result.items.filter((item) => !(item.groupId && item.type === 'CHECKIN' && !item.planId)).map((item) => ({
        ...item,
        participationHint: participationListHint(item),
      }));
      this.setData({
        activities: page === 1 ? mapped : [...this.data.activities, ...mapped],
        page,
        hasMore: page * result.pageSize < result.total,
      });
    } catch (error) {
      if (requestId === this.listRequestId) {
        this.setData({
          error: error instanceof AppError ? error.message : '加载失败，请检查网络后重试',
        });
      }
    } finally {
      if (requestId === this.listRequestId) this.setData({ loading: false });
    }
  },
  openActivity(event: WechatMiniprogram.TouchEvent) {
    const id = event.currentTarget.dataset.id as string;
    wx.navigateTo({ url: `${ROUTES.activityDetail}?id=${encodeURIComponent(id)}` });
  },

  createActivity() {
    wx.navigateTo({ url: ROUTES.activityEntry });
  },
});
