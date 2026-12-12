import { ROUTES } from '../../constants/routes';

Page({
  data: {
    joinCode: '',
  },

  goCreateDirect() {
    wx.navigateTo({ url: ROUTES.activityCreate });
  },

  goTemplates() {
    wx.navigateTo({ url: ROUTES.templates });
  },

  goDrafts() {
    wx.navigateTo({ url: ROUTES.activityDrafts });
  },

  onJoinCode(event: WechatMiniprogram.Input) {
    this.setData({ joinCode: event.detail.value.trim() });
  },

  joinByCode() {
    const code = this.data.joinCode.trim();
    if (!code) {
      wx.showToast({ title: '请输入邀请码', icon: 'none' });
      return;
    }
    wx.navigateTo({
      url: `${ROUTES.invite}?c=${encodeURIComponent(code)}`,
    });
  },
});
