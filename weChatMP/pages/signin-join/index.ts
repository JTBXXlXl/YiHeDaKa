import { ROUTES } from '../../constants/routes';
import { activityService } from '../../services/activities';
import {
  canOneTapSignin,
  getOrCreateDeviceId,
  mapSigninError,
  parseSigninScanPayload,
  shouldRefreshQrToken,
  signinService,
  signinSessionCache,
  SigninScanInput,
} from '../../services/signin';
import { authStore } from '../../stores/auth';
import { harvestSubscribeQuota } from '../../services/reminders';
import { newIdempotencyKey } from '../../utils/idempotency';

Page({
  oneTapKey: '',
  scanKey: '',
  pendingScan: null as SigninScanInput | null,
  data: {
    loading: true,
    error: '',
    notice: '',
    busy: false,
    signed: false,
    needsLogin: false,
    activityId: '',
    activityTitle: '',
    sessionId: '',
    resultId: '',
    resultDate: '',
    resultTime: '',
    resultSourceText: '',
  },

  onLoad(options: { activityId?: string; sessionId?: string; token?: string; scene?: string }) {
    const activityId = options.activityId || '';
    const sessionId = options.sessionId || signinSessionCache.load(activityId);
    this.setData({ activityId, sessionId });
    if (options.scene) {
      this.pendingScan = parseSigninScanPayload(options.scene);
    } else if (options.token) {
      this.pendingScan = parseSigninScanPayload(options.token) || { token: options.token };
    }
    void this.bootstrap();
  },

  onShow() {
    if (this.data.needsLogin && authStore.getState().isAuthenticated) {
      void this.bootstrap();
    }
  },

  reload() {
    void this.bootstrap();
  },

  goLogin() {
    wx.navigateTo({ url: `${ROUTES.login}?from=signin` });
  },

  async bootstrap() {
    this.setData({ loading: true, error: '', notice: '', needsLogin: false });
    try {
      authStore.restore();
      if (!authStore.getState().isAuthenticated) {
        this.setData({ loading: false, needsLogin: true });
        return;
      }
      if (this.data.activityId) {
        const activity = await activityService.get(this.data.activityId);
        if (!canOneTapSignin(activity) && activity.type === 'SIGNIN') {
          this.setData({ error: '当前身份不可签到，或活动未发布' });
          return;
        }
        if (activity.type !== 'SIGNIN') {
          this.setData({ error: '仅签到活动支持此入口' });
          return;
        }
        this.setData({ activityTitle: activity.title });
      }
      if (this.pendingScan) {
        const input = this.pendingScan;
        this.pendingScan = null;
        await this.submitScan(input);
      }
    } catch (error) {
      this.setData({ error: mapSigninError(error) });
    } finally {
      this.setData({ loading: false });
    }
  },

  async oneTap() {
    if (this.data.busy || this.data.signed || !this.data.sessionId) return;
    this.setData({ busy: true, notice: '' });
    try {
      await harvestSubscribeQuota();
      if (!this.oneTapKey) this.oneTapKey = await newIdempotencyKey('signin-tap');
      const result = await signinService.oneTap(this.data.sessionId, this.oneTapKey);
      this.applyResult(result);
      this.oneTapKey = '';
    } catch (error) {
      const msg = mapSigninError(error);
      this.setData({ notice: msg });
      if (!/超时|网络/.test(msg)) this.oneTapKey = '';
    } finally {
      this.setData({ busy: false });
    }
  },

  scanCode() {
    if (this.data.busy || this.data.signed) return;
    wx.scanCode({
      onlyFromCamera: false,
      scanType: ['qrCode'],
      success: (res) => {
        const input = parseSigninScanPayload(res.result || '');
        if (!input) {
          this.setData({ notice: '未识别到有效签到码' });
          return;
        }
        void this.submitScan(input);
      },
      fail: (error) => {
        const msg = String(error.errMsg || '');
        if (/cancel/i.test(msg)) {
          this.setData({ notice: '已取消扫码' });
          return;
        }
        this.setData({ notice: '无法打开扫码，请检查相机权限后重试' });
      },
    });
  },

  async submitScan(input: SigninScanInput) {
    if (this.data.busy || this.data.signed) return;
    this.setData({ busy: true, notice: '' });
    try {
      await harvestSubscribeQuota();
      if (!this.scanKey) this.scanKey = await newIdempotencyKey('signin-scan');
      const result = await signinService.scan(input, this.scanKey, getOrCreateDeviceId());
      this.applyResult(result);
      this.scanKey = '';
    } catch (error) {
      this.setData({ notice: mapSigninError(error) });
      if (shouldRefreshQrToken(error)) {
        this.scanKey = '';
      } else {
        const msg = mapSigninError(error);
        if (!/超时|网络/.test(msg)) this.scanKey = '';
      }
    } finally {
      this.setData({ busy: false });
    }
  },

  applyResult(result: {
    id: string;
    sessionId: string;
    activityId: string;
    targetDate: string;
    signedAt: string;
    source: string;
  }) {
    if (this.data.activityId) {
      signinSessionCache.save(this.data.activityId, result.sessionId);
    }
    this.setData({
      signed: true,
      sessionId: result.sessionId,
      activityId: result.activityId || this.data.activityId,
      resultId: result.id,
      resultDate: result.targetDate,
      resultTime: String(result.signedAt).replace('T', ' ').slice(0, 19),
      resultSourceText: result.source === 'QR' ? '扫码' : '一键',
      notice: '',
    });
  },
});
