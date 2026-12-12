import { ROUTES } from '../../constants/routes';
import {
  formatExportProgress,
  formatExportStatus,
  type ExportJob,
  type ExportStatus,
} from '../../services/export';
import {
  canManagePlatformExports,
  loadPlatformRoles,
  mapPlatformError,
  platformCopy,
  staffService,
} from '../../services/platform';
import { newIdempotencyKey } from '../../utils/idempotency';

interface ExportRow extends ExportJob {
  statusLabel: string;
  progressLabel: string;
  canRetry: boolean;
}

function toRow(row: ExportJob): ExportRow {
  return {
    ...row,
    statusLabel: formatExportStatus(row.status as ExportStatus),
    progressLabel: formatExportProgress(row),
    // BE-03 仅提供 export-jobs 列表/详情，无 retry
    canRetry: false,
  };
}

Page({
  data: {
    loading: true,
    busyId: '',
    error: '',
    emptyLabel: platformCopy.emptyExports as string,
    items: [] as ExportRow[],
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
      if (!canManagePlatformExports(roles)) {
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
      const data = await staffService.listExports({ page: 1, pageSize: 50 });
      this.setData({ loading: false, items: (data.items || []).map(toRow) });
    } catch (error) {
      this.setData({ loading: false, error: mapPlatformError(error) });
    }
  },

  onRetry(event: WechatMiniprogram.TouchEvent) {
    const id = String(event.currentTarget.dataset.id || '');
    if (!id || this.data.busyId) return;
    void this.retry(id);
  },

  async retry(id: string) {
    this.setData({ busyId: id });
    try {
      const key = await newIdempotencyKey('staff-export-retry');
      await staffService.retryExport(id, key);
      await this.load();
      wx.showToast({ title: '已重试', icon: 'success' });
    } catch (error) {
      this.setData({ error: mapPlatformError(error) });
    } finally {
      this.setData({ busyId: '' });
    }
  },
});
