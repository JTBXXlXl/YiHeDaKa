import { showToast } from '../../utils/ui-overlay';
import { ROUTES } from '../../constants/routes';
import {
  helpService,
  mapHelpError,
  type HelpManageArticle,
  type HelpManageStatus,
} from '../../services/help';
import {
  canManageHelp,
  loadPlatformRoles,
  mapPlatformError,
  platformCopy,
} from '../../services/platform';

function statusLabel(status?: string | null): string {
  const key = String(status || '').toUpperCase();
  if (key === 'DRAFT') return '草稿';
  if (key === 'PUBLISHED') return '已发布';
  if (key === 'ARCHIVED') return '已归档';
  return status || '未知';
}

interface HelpRow extends HelpManageArticle {
  statusLabel: string;
}

Page({
  data: {
    loading: true,
    busyId: '',
    error: '',
    emptyLabel: platformCopy.emptyHelp as string,
    items: [] as HelpRow[],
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
      if (!canManageHelp(roles)) {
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
      const data = await helpService.manageArticles({ page: 1, pageSize: 50 });
      this.setData({
        loading: false,
        items: (data.items || []).map((row) => ({ ...row, statusLabel: statusLabel(row.status) })),
      });
    } catch (error) {
      this.setData({ loading: false, error: mapHelpError(error) || mapPlatformError(error) });
    }
  },

  onPatch(event: WechatMiniprogram.TouchEvent) {
    const id = String(event.currentTarget.dataset.id || '');
    const status = String(event.currentTarget.dataset.status || '') as HelpManageStatus;
    if (!id || !status || this.data.busyId) return;
    void this.patch(id, status);
  },

  async patch(id: string, status: HelpManageStatus) {
    this.setData({ busyId: id });
    try {
      await helpService.patchManageArticle(id, { status });
      await this.load();
      showToast({ title: '已更新', icon: 'success' });
    } catch (error) {
      this.setData({ error: mapHelpError(error) || mapPlatformError(error) });
    } finally {
      this.setData({ busyId: '' });
    }
  },
});
