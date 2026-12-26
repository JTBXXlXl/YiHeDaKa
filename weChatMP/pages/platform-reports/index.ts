import { showToast } from '../../utils/ui-overlay';
import { ROUTES } from '../../constants/routes';
import {
  reportReasonLabel,
  reportStatusLabel,
  reportTargetLabel,
  type ContentReport,
  type ReportAction,
} from '../../services/content-reports';
import {
  canModerateReports,
  loadPlatformRoles,
  mapPlatformError,
  platformCopy,
  staffService,
} from '../../services/platform';
import { newIdempotencyKey } from '../../utils/idempotency';

interface ReportRow extends ContentReport {
  targetLabel: string;
  reasonLabel: string;
  statusLabel: string;
  canReview: boolean;
}

function toRow(row: ContentReport): ReportRow {
  const status = String(row.status || '').toUpperCase();
  return {
    ...row,
    targetLabel: reportTargetLabel(row.targetType),
    reasonLabel: reportReasonLabel(row.reason),
    statusLabel: reportStatusLabel(row.status),
    canReview: status === 'OPEN' || status === 'IN_REVIEW',
  };
}

Page({
  data: {
    loading: true,
    busyId: '',
    error: '',
    emptyLabel: platformCopy.emptyReports as string,
    items: [] as ReportRow[],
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
      if (!canModerateReports(roles)) {
        showToast({ title: platformCopy.noPermission, icon: 'none' });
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
      const data = await staffService.listReports({ page: 1, pageSize: 50 });
      this.setData({ loading: false, items: (data.items || []).map(toRow) });
    } catch (error) {
      this.setData({ loading: false, error: mapPlatformError(error) });
    }
  },

  onResolve(event: WechatMiniprogram.TouchEvent) {
    const id = String(event.currentTarget.dataset.id || '');
    const action = String(event.currentTarget.dataset.action || '') as ReportAction | '';
    if (!id || this.data.busyId) return;
    void this.review(id, {
      status: action === 'NO_ACTION' ? 'REJECTED' : 'RESOLVED',
      action: action || 'HIDE',
    });
  },

  async review(id: string, body: { status: 'RESOLVED' | 'REJECTED'; action?: ReportAction }) {
    this.setData({ busyId: id });
    try {
      const key = await newIdempotencyKey('staff-report');
      await staffService.reviewReport(id, body, key);
      await this.load();
      showToast({ title: '已处理', icon: 'success' });
    } catch (error) {
      this.setData({ error: mapPlatformError(error) });
    } finally {
      this.setData({ busyId: '' });
    }
  },
});
