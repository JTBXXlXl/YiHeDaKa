import { activityService, Activity } from '../../services/activities';
import { AppError } from '../../services/http';
import {
  canConfigureMakeup,
  defaultMakeupRule,
  isGroupMakeupActivity,
  makeupService,
  mapMakeupError,
  summarizeMakeupRule,
  validateMakeupRuleInput,
  type MakeupRule,
  type MakeupRuleInput,
} from '../../services/makeup';
import { ROUTES } from '../../constants/routes';

function parseOptionalInt(text: string): number | null | undefined {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const value = Number(trimmed);
  if (!Number.isFinite(value)) return undefined;
  return Math.trunc(value);
}

Page({
  data: {
    activityId: '',
    loading: true,
    error: '',
    notice: '',
    busy: false,
    canEdit: false,
    approvalLocked: false,
    activity: {} as Activity,
    enabled: false,
    requestWindowDays: '7',
    monthlyQuotaText: '1',
    activityQuotaText: '',
    requiresApproval: true,
    restoreStreak: false,
    countForLeaderboard: false,
    version: 0,
    summary: [] as string[],
  },

  onLoad(options: { activityId?: string; id?: string }) {
    this.setData({ activityId: options.activityId || options.id || '' });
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
        makeupService.getRule(this.data.activityId).catch(() => defaultMakeupRule(this.data.activityId)),
      ]);
      const isGroup = isGroupMakeupActivity(activity);
      const canEdit = canConfigureMakeup(activity);
      const projected = isGroup ? { ...rule, requiresApproval: true } : rule;
      this.applyRule(projected, canEdit, isGroup);
      this.setData({
        activity,
        canEdit,
        approvalLocked: isGroup,
        // ruleSubtitle: isGroup
        //   ? '仅圈主可配置；群组补卡强制须审批。降低额度不得低于已占用次数。'
        //   : '仅活动创建者可配置；降低额度不得低于已占用次数（由服务端校验）。',
      });
    } catch (error) {
      this.setData({
        error: error instanceof AppError ? error.message : '加载失败，请检查网络后重试',
      });
    } finally {
      this.setData({ loading: false });
    }
  },

  applyRule(rule: MakeupRule, canEdit?: boolean, isGroup?: boolean) {
    const group = isGroup ?? isGroupMakeupActivity(this.data.activity);
    this.setData({
      enabled: rule.enabled,
      requestWindowDays: String(rule.requestWindowDays),
      monthlyQuotaText: rule.monthlyQuota == null ? '' : String(rule.monthlyQuota),
      activityQuotaText: rule.activityQuota == null ? '' : String(rule.activityQuota),
      requiresApproval: group ? true : rule.requiresApproval,
      restoreStreak: rule.restoreStreak,
      countForLeaderboard: rule.countForLeaderboard,
      version: rule.version,
      summary: summarizeMakeupRule(rule, group),
      canEdit: canEdit ?? this.data.canEdit,
      approvalLocked: group,
    });
  },

  currentInput(): MakeupRuleInput | null {
    const windowDays = Number(this.data.requestWindowDays);
    const monthly = parseOptionalInt(this.data.monthlyQuotaText);
    const activityQuota = parseOptionalInt(this.data.activityQuotaText);
    if (monthly === undefined || activityQuota === undefined) return null;
    const isGroup = isGroupMakeupActivity(this.data.activity);
    return {
      enabled: this.data.enabled,
      requestWindowDays: Number.isFinite(windowDays) ? Math.trunc(windowDays) : NaN,
      monthlyQuota: monthly,
      activityQuota,
      requiresApproval: isGroup ? true : this.data.requiresApproval,
      restoreStreak: this.data.restoreStreak,
      countForLeaderboard: this.data.countForLeaderboard,
    };
  },

  refreshSummary() {
    const input = this.currentInput();
    if (!input || validateMakeupRuleInput(input)) return;
    this.setData({
      summary: summarizeMakeupRule(
        {
          ...input,
          activityId: this.data.activityId,
          version: this.data.version,
        },
        isGroupMakeupActivity(this.data.activity),
      ),
    });
  },

  onEnabled(event: WechatMiniprogram.SwitchChange) {
    this.setData({ enabled: Boolean(event.detail.value) });
    this.refreshSummary();
  },

  onWindowDays(event: WechatMiniprogram.Input) {
    this.setData({ requestWindowDays: event.detail.value });
    this.refreshSummary();
  },

  onMonthlyQuota(event: WechatMiniprogram.Input) {
    this.setData({ monthlyQuotaText: event.detail.value });
    this.refreshSummary();
  },

  onActivityQuota(event: WechatMiniprogram.Input) {
    this.setData({ activityQuotaText: event.detail.value });
    this.refreshSummary();
  },

  onRequiresApproval(event: WechatMiniprogram.SwitchChange) {
    if (this.data.approvalLocked) {
      this.setData({ requiresApproval: true });
      return;
    }
    this.setData({ requiresApproval: Boolean(event.detail.value) });
    this.refreshSummary();
  },

  onRestoreStreak(event: WechatMiniprogram.SwitchChange) {
    this.setData({ restoreStreak: Boolean(event.detail.value) });
    this.refreshSummary();
  },

  onCountLeaderboard(event: WechatMiniprogram.SwitchChange) {
    this.setData({ countForLeaderboard: Boolean(event.detail.value) });
    this.refreshSummary();
  },

  async onSave() {
    if (!this.data.canEdit || this.data.busy) return;
    const input = this.currentInput();
    if (!input) {
      this.setData({ notice: '额度须为整数，或不填表示不限' });
      return;
    }
    const invalid = validateMakeupRuleInput(input);
    if (invalid) {
      this.setData({ notice: invalid });
      return;
    }
    this.setData({ busy: true, notice: '' });
    try {
      const rule = await makeupService.upsertRule(this.data.activityId, input);
      this.applyRule(rule, true);
      wx.showToast({ title: '已保存', icon: 'success' });
    } catch (error) {
      this.setData({ notice: mapMakeupError(error) });
    } finally {
      this.setData({ busy: false });
    }
  },

  openRequests() {
    if (!this.data.activityId) return;
    wx.navigateTo({
      url: `${ROUTES.makeupRequests}?activityId=${encodeURIComponent(this.data.activityId)}&mode=activity`,
    });
  },
});
