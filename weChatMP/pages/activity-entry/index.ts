import { ROUTES } from '../../constants/routes';

Page({
goCreateDirect() {
    wx.navigateTo({ url: ROUTES.activityCreate });
  },

  goTemplates() {
    wx.navigateTo({ url: ROUTES.templates });
  },

  goDrafts() {
    wx.navigateTo({ url: ROUTES.activityDrafts });
  },

});
