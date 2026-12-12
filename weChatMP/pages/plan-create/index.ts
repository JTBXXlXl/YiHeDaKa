import { ROUTES } from '../../constants/routes';
import { AppError } from '../../services/http';
import { mapPlanError, planService, validatePlan } from '../../services/plans';
import { harvestSubscribeQuota } from '../../services/reminders';
import { newIdempotencyKey } from '../../utils/idempotency';

function todayYmd(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

Page({
  pendingKey: '',
  data: {
    groupId: '',
    name: '',
    goal: '',
    startDate: todayYmd(),
    endDate: '',
    submitting: false,
    error: '',
  },
  onLoad(options: { groupId?: string }) {
    this.setData({ groupId: options.groupId || '', startDate: todayYmd() });
  },
  nameInput(event: WechatMiniprogram.Input) {
    this.pendingKey = '';
    this.setData({ name: event.detail.value, error: '' });
  },
  goalInput(event: WechatMiniprogram.TextareaInput) {
    this.pendingKey = '';
    this.setData({ goal: event.detail.value, error: '' });
  },
  onStartDate(event: WechatMiniprogram.PickerChange) {
    this.pendingKey = '';
    this.setData({ startDate: String(event.detail.value), error: '' });
  },
  onEndDate(event: WechatMiniprogram.PickerChange) {
    this.pendingKey = '';
    this.setData({ endDate: String(event.detail.value), error: '' });
  },
  clearEndDate() {
    this.pendingKey = '';
    this.setData({ endDate: '' });
  },
  async submit() {
    if (this.data.submitting) return;
    if (!this.data.groupId) {
      this.setData({ error: '缺少圈子 ID' });
      return;
    }
    const input = {
      name: this.data.name.trim(),
      goal: this.data.goal.trim() || undefined,
      timezone: 'Asia/Shanghai',
      startDate: this.data.startDate,
      endDate: this.data.endDate || undefined,
    };
    const invalid = validatePlan(input);
    if (invalid) {
      this.setData({ error: invalid });
      return;
    }
    this.setData({ submitting: true, error: '' });
    try {
      await harvestSubscribeQuota();
      if (!this.pendingKey) this.pendingKey = await newIdempotencyKey();
      const plan = await planService.create(this.data.groupId, input, this.pendingKey);
      this.pendingKey = '';
      wx.redirectTo({ url: `${ROUTES.planDetail}?id=${encodeURIComponent(plan.id)}` });
    } catch (error) {
      this.setData({
        error: error instanceof AppError ? mapPlanError(error) : '创建失败，请重试',
      });
    } finally {
      this.setData({ submitting: false });
    }
  },
});
