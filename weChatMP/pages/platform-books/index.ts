import { ROUTES } from '../../constants/routes';
import {
  canReviewPublicBooks,
  loadPlatformRoles,
  mapPlatformError,
  platformCopy,
  staffService,
  type StaffBookReviewItem,
} from '../../services/platform';
import { newIdempotencyKey } from '../../utils/idempotency';

Page({
  data: {
    loading: true,
    busyId: '',
    error: '',
    emptyLabel: platformCopy.emptyBooks as string,
    items: [] as StaffBookReviewItem[],
  },

  onLoad() {
  },

  onShow() {
    void this.guardAndLoad();
  },

  onPullDownRefresh() {
    void this.load().finally(() => wx.stopPullDownRefresh());
  },

  async guardAndLoad() {
    try {
      const roles = await loadPlatformRoles();
      if (!canReviewPublicBooks(roles)) {
        wx.showToast({ title: platformCopy.noPermission, icon: 'none' });
        wx.navigateBack({ fail: () => wx.redirectTo({ url: ROUTES.platformOps }) });
        return;
      }
      await this.load();
    } catch (error) {
      this.setData({ loading: false, error: mapPlatformError(error) });
    }
  },

  async load() {
    this.setData({ loading: true, error: '' });
    try {
      const data = await staffService.listBookReviews({ page: 1, pageSize: 50, status: 'PENDING' });
      this.setData({ loading: false, items: data.items || [] });
    } catch (error) {
      this.setData({ loading: false, error: mapPlatformError(error) });
    }
  },

  onDecide(event: WechatMiniprogram.TouchEvent) {
    const id = String(event.currentTarget.dataset.id || '');
    const decision = String(event.currentTarget.dataset.decision || '') as 'APPROVED' | 'REJECTED';
    if (!id || !decision || this.data.busyId) return;
    void this.decide(id, decision);
  },

  async decide(id: string, decision: 'APPROVED' | 'REJECTED') {
    this.setData({ busyId: id });
    try {
      const key = await newIdempotencyKey('staff-book');
      await staffService.reviewBook(id, { decision }, key);
      await this.load();
      wx.showToast({ title: decision === 'APPROVED' ? '已通过' : '已驳回', icon: 'success' });
    } catch (error) {
      this.setData({ error: mapPlatformError(error) });
    } finally {
      this.setData({ busyId: '' });
    }
  },
});
