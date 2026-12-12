import { activityService, Activity } from '../../services/activities';
import { AppError } from '../../services/http';
import {
  canApplyMakeup,
  isGroupMakeupActivity,
  MAKEUP_STATUS_LABELS,
  makeupService,
  mapMakeupError,
  summarizeMakeupRule,
  validateMakeupApplyInput,
  type MakeupRequestStatus,
} from '../../services/makeup';
import { newIdempotencyKey } from '../../utils/idempotency';
import { ROUTES } from '../../constants/routes';
import { harvestSubscribeQuota } from '../../services/reminders';

Page({
  data: {
    activityId: '',
    loading: true,
    error: '',
    notice: '',
    busy: false,
    submitted: false,
    canApply: false,
    ruleEnabled: false,
    activity: {} as Activity,
    summary: [] as string[],
    targetDate: '',
    reason: '',
    resultId: '',
    resultStatusLabel: '',
    resultDate: '',
    idempotencyKey: '',
  },

  onLoad(options: { activityId?: string; id?: string; targetDate?: string }) {
    this.setData({
      activityId: options.activityId || options.id || '',
      targetDate: options.targetDate || '',
    });
    void this.reload();
  },

  reload() {
    void this.bootstrap();
  },

  async bootstrap() {
    if (!this.data.activityId) {
      this.setData({ loading: false, error: '缺少活动 ID' });
      return;
    }
    this.setData({ loading: true, error: '', notice: '' });
    try {
      const [activity, rule] = await Promise.all([
        activityService.get(this.data.activityId),
        makeupService.getRule(this.data.activityId),
      ]);
      this.setData({
        activity,
        ruleEnabled: rule.enabled,
        canApply: canApplyMakeup(activity, rule),
        summary: summarizeMakeupRule(rule, isGroupMakeupActivity(activity)),
      });
    } catch (error) {
      this.setData({
        error: error instanceof AppError ? error.message : '加载失败，请检查网络后重试',
      });
    } finally {
      this.setData({ loading: false });
    }
  },

  onDate(event: WechatMiniprogram.PickerChange) {
    this.setData({ targetDate: String(event.detail.value || '') });
  },

  onReason(event: WechatMiniprogram.Input) {
    this.setData({ reason: event.detail.value });
  },

  async onSubmit() {
    if (this.data.busy || this.data.submitted || !this.data.canApply) return;
    const invalid = validateMakeupApplyInput({
      targetDate: this.data.targetDate,
      reason: this.data.reason,
    });
    if (invalid) {
      this.setData({ notice: invalid });
      return;
    }
    this.setData({ busy: true, notice: '' });
    try {
      await harvestSubscribeQuota();
      let key = this.data.idempotencyKey;
      if (!key) {
        key = await newIdempotencyKey('makeup-req');
        this.setData({ idempotencyKey: key });
      }
      const result = await makeupService.createRequest(
        this.data.activityId,
        {
          targetDate: this.data.targetDate,
          reason: this.data.reason.trim() || undefined,
        },
        key,
      );
      this.setData({
        submitted: true,
        resultId: result.id,
        resultStatusLabel: MAKEUP_STATUS_LABELS[result.status as MakeupRequestStatus] || result.status,
        resultDate: result.targetDate,
      });
      wx.showToast({ title: '申请已提交', icon: 'success' });
    } catch (error) {
      const network =
        error instanceof AppError && (error.code === 'TIMEOUT' || error.code === 'NETWORK_ERROR');
      if (
        !network &&
        error instanceof AppError &&
        (error.code === 'CONFLICT' ||
          error.code === 'MAKEUP_WINDOW_EXPIRED' ||
          error.code === 'MAKEUP_QUOTA_EXCEEDED' ||
          error.code === 'VALIDATION_FAILED')
      ) {
        this.setData({ idempotencyKey: '' });
      }
      this.setData({ notice: mapMakeupError(error) });
    } finally {
      this.setData({ busy: false });
    }
  },

  openMine() {
    wx.navigateTo({ url: `${ROUTES.makeupRequests}?mode=mine` });
  },
});
