import { ROUTES } from '../../constants/routes';

Page({
  data: {},

  onLoad() {
  },

  openServiceAgreement() {
    wx.navigateTo({ url: ROUTES.serviceAgreement });
  },

  openPrivacyPolicy() {
    wx.navigateTo({ url: ROUTES.privacyPolicy });
  },
});
