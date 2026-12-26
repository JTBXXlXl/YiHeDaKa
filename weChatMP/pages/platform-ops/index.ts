import { showToast } from '../../utils/ui-overlay';
import { ROUTES } from '../../constants/routes';
import {
  buildPlatformMenus,
  hasAnyPlatformRole,
  loadPlatformRoles,
  mapPlatformError,
  platformCopy,
  platformRoleLabel,
  type PlatformMenuItem,
  type PlatformRole,
} from '../../services/platform';

Page({
  data: {
    title: platformCopy.entryTitle as string,
    lead: platformCopy.hubLead as string,
    loading: true,
    error: '',
    roles: [] as PlatformRole[],
    roleLabels: [] as string[],
    menus: [] as PlatformMenuItem[],
  },

  onLoad() {
  },

  onShow() {
    void this.bootstrap();
  },

  async bootstrap() {
    this.setData({ loading: true, error: '' });
    try {
      const roles = await loadPlatformRoles(true);
      if (!hasAnyPlatformRole(roles)) {
        showToast({ title: platformCopy.noPermission, icon: 'none' });
        setTimeout(() => {
          wx.navigateBack({
            fail: () => wx.switchTab({ url: ROUTES.profile }),
          });
        }, 400);
        this.setData({ loading: false, roles: [], menus: [], roleLabels: [] });
        return;
      }
      this.setData({
        loading: false,
        roles,
        roleLabels: roles.map(platformRoleLabel),
        menus: buildPlatformMenus(roles),
      });
    } catch (error) {
      this.setData({ loading: false, error: mapPlatformError(error) });
    }
  },

  openMenu(event: WechatMiniprogram.TouchEvent) {
    const route = String(event.currentTarget.dataset.route || '');
    if (!route) return;
    wx.navigateTo({ url: route });
  },
});
