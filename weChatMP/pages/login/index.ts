import { showToast } from '../../utils/ui-overlay';
import { ROUTES } from '../../constants/routes';
import { login } from '../../services/auth';
import { AppError } from '../../services/http';
import { requirePrivacyAuthorize } from '../../utils/privacy-authorize';

type LoginPageData = {
  isSubmitting: boolean;
  errorText: string;
  agreed: boolean;
  loginDisabled: boolean;
  loginPressed: boolean;
  loginSpring: boolean;
  rippleActive: boolean;
  rippleExpanding: boolean;
  rippleX: number;
  rippleY: number;
};

Page({
  fromInvite: false,
  springTimer: 0 as ReturnType<typeof setTimeout> | number,
  rippleTimer: 0 as ReturnType<typeof setTimeout> | number,

  data: {
    isSubmitting: false,
    errorText: '',
    agreed: false,
    loginDisabled: true,
    loginPressed: false,
    loginSpring: false,
    rippleActive: false,
    rippleExpanding: false,
    rippleX: 0,
    rippleY: 0,
  } as LoginPageData,

  onUnload() {
    if (this.springTimer) clearTimeout(this.springTimer);
    if (this.rippleTimer) clearTimeout(this.rippleTimer);
  },

  onLoad(options: { from?: string }) {
    this.fromInvite = options.from === 'invite';
  },

  handleCancel() {
    if (this.data.isSubmitting) return;
    if (getCurrentPages().length > 1) {
      wx.navigateBack({ delta: 1, fail: () => wx.switchTab({ url: ROUTES.circles }) });
      return;
    }
    wx.switchTab({ url: ROUTES.circles });
  },

  syncLoginDisabled(extra: Partial<LoginPageData> = {}) {
    const agreed = typeof extra.agreed === 'boolean' ? extra.agreed : this.data.agreed;
    const isSubmitting =
      typeof extra.isSubmitting === 'boolean' ? extra.isSubmitting : this.data.isSubmitting;
    this.setData({
      ...extra,
      loginDisabled: !agreed || isSubmitting,
    });
  },

  onAgreeChange(event: WechatMiniprogram.CheckboxGroupChange) {
    const values = event.detail.value || [];
    this.syncLoginDisabled({
      agreed: values.indexOf('agree') >= 0,
      errorText: '',
    });
  },

  openServiceAgreement() {
    wx.navigateTo({ url: ROUTES.serviceAgreement });
  },

  openPrivacyPolicy() {
    wx.navigateTo({ url: ROUTES.privacyPolicy });
  },

  triggerHaptic() {
    try {
      wx.vibrateShort({ type: 'light' });
    } catch (_) {
      // 部分环境不支持触觉反馈，忽略即可
    }
  },

  spawnRipple(clientX: number, clientY: number) {
    if (this.rippleTimer) clearTimeout(this.rippleTimer);

    const query = wx.createSelectorQuery();
    query.select('#login-action').boundingClientRect();
    query.exec((res) => {
      const rect = res && res[0];
      if (!rect) return;

      this.setData({
        rippleActive: false,
        rippleExpanding: false,
      });

      // 下一帧再挂载，确保动画可重复触发
      setTimeout(() => {
        this.setData({
          rippleX: clientX - rect.left,
          rippleY: clientY - rect.top,
          rippleActive: true,
          rippleExpanding: true,
        });
        this.rippleTimer = setTimeout(() => {
          this.setData({ rippleActive: false, rippleExpanding: false });
        }, 580);
      }, 16);
    });
  },

  onLoginTouchStart(event: WechatMiniprogram.TouchEvent) {
    if (this.data.loginDisabled) return;
    const touch = event.touches && event.touches[0];
    if (!touch) return;

    this.triggerHaptic();
    if (this.springTimer) clearTimeout(this.springTimer);
    this.setData({
      loginPressed: true,
      loginSpring: false,
    });
    this.spawnRipple(touch.clientX, touch.clientY);
  },

  onLoginTouchEnd() {
    if (!this.data.loginPressed) return;
    this.setData({
      loginPressed: false,
      loginSpring: true,
    });
    if (this.springTimer) clearTimeout(this.springTimer);
    this.springTimer = setTimeout(() => {
      this.setData({ loginSpring: false });
    }, 430);
  },

  async handleLogin() {
    if (this.data.isSubmitting) return;
    if (!this.data.agreed) {
      this.setData({ errorText: '请先勾选并同意《服务协议》和《隐私政策》' });
      return;
    }
    this.syncLoginDisabled({ isSubmitting: true, errorText: '' });
    try {
      // M8-FE-01：平台隐私同意（基础库支持时）；拒绝则不发起登录
      const privacyOk = await requirePrivacyAuthorize();
      if (!privacyOk) {
        this.setData({ errorText: '需同意隐私保护提示后才能登录' });
        return;
      }
      await login();
      showToast({ title: '登录成功', icon: 'success' });
      setTimeout(() => {
        if (this.fromInvite) wx.navigateBack({ delta: 1 });
        else wx.switchTab({ url: ROUTES.circles });
      }, 500);
    } catch (error) {
      const code = error instanceof AppError ? error.code : '';
      const errorText =
        code === 'ACCOUNT_DISABLED'
          ? '账号已被禁用，请联系管理员'
          : code === 'WECHAT_CODE_INVALID'
            ? '登录凭证已过期，请重新点击登录'
            : code === 'WECHAT_LOGIN_UNAVAILABLE'
              ? '微信登录服务暂不可用，请稍后重试'
              : code === 'TIMEOUT'
                ? '登录超时，请稍后重试'
                : code === 'NETWORK_ERROR'
                  ? '无法连接服务器，请检查网络后重试'
                  : '登录未完成，请检查网络后重试';
      this.setData({ errorText });
    } finally {
      this.syncLoginDisabled({ isSubmitting: false });
    }
  },

});
