import { ROUTES } from '../../constants/routes';
import { AppError } from '../../services/http';
import {
  ActivityTemplate,
  canMaintainTemplate,
  templateScopeLabel,
  templateService,
} from '../../services/templates';
import { newIdempotencyKey } from '../../utils/idempotency';

function ruleSummary(template: ActivityTemplate): string {
  const snapshot = template.ruleSnapshot;
  const rules = snapshot?.rules;
  if (!rules) return '规则快照不可用';
  const frequency =
    rules.frequencyType === 'WEEKLY' ? '每周' : rules.frequencyType === 'CUSTOM' ? '自定义日期' : '每日';
  const parts = [
    rules.contentRule?.text?.enabled ? '文字' : '',
    rules.contentRule?.image?.enabled ? '图片' : '',
    rules.contentRule?.file?.enabled ? '文件' : '',
  ].filter(Boolean);
  return `${snapshot.timezone || 'Asia/Shanghai'} · ${frequency} · 上限 ${rules.dailySubmissionLimit} 次${parts.length ? ` · ${parts.join('/')}` : ' · 无内容要求'}`;
}

Page({
  pendingKey: '',
  data: {
    id: '',
    loading: true,
    busy: false,
    error: '',
    template: {} as ActivityTemplate,
    scopeLabel: '',
    typeLabel: '',
    ruleSummary: '',
    canMaintain: false,
    title: '',
    startAt: '',
    endAt: '',
    groupId: '',
  },

  onLoad(options: { id?: string }) {
    if (!options.id) {
      this.setData({ loading: false, error: '模板无效' });
      return;
    }
    this.setData({ id: options.id });
    void this.reload();
  },

  async reload() {
    if (!this.data.id) return;
    this.setData({ loading: true, error: '' });
    try {
      const template = await templateService.get(this.data.id);
      this.pendingKey = '';
      this.setData({
        template,
        scopeLabel: templateScopeLabel(template.scope),
        typeLabel: template.activityType === 'CHECKIN' ? '学习打卡' : '一键签到',
        ruleSummary: ruleSummary(template),
        canMaintain: canMaintainTemplate(template.scope) && template.status === 'ACTIVE',
        title: template.titleTemplate,
        groupId: '',
      });
    } catch (error) {
      this.setData({ error: error instanceof AppError ? error.message : '加载失败，请重试', template: {} as ActivityTemplate });
    } finally {
      this.setData({ loading: false });
    }
  },

  titleInput(event: WechatMiniprogram.Input) { this.setData({ title: event.detail.value }); this.pendingKey = ''; },
  startInput(event: WechatMiniprogram.Input) { this.setData({ startAt: event.detail.value }); this.pendingKey = ''; },
  endInput(event: WechatMiniprogram.Input) { this.setData({ endAt: event.detail.value }); this.pendingKey = ''; },
  groupInput(event: WechatMiniprogram.Input) { this.setData({ groupId: event.detail.value }); this.pendingKey = ''; },

  editTemplate() {
    wx.navigateTo({ url: `${ROUTES.templateEdit}?id=${encodeURIComponent(this.data.id)}` });
  },

  archiveTemplate() {
    wx.showModal({
      title: '归档模板',
      content: '归档后不再出现在可用列表；已从该模板创建的活动不受影响。',
      confirmColor: '#B42318',
      success: async ({ confirm }) => {
        if (!confirm || this.data.busy) return;
        this.setData({ busy: true, error: '' });
        try {
          await templateService.archive(this.data.id);
          wx.showToast({ title: '已归档', icon: 'success' });
          wx.navigateBack({ delta: 1 });
        } catch (error) {
          this.setData({ error: error instanceof AppError ? error.message : '归档失败，请重试' });
        } finally {
          this.setData({ busy: false });
        }
      },
    });
  },

  async useTemplate() {
    if (this.data.busy || !this.data.template.id) return;
    const title = this.data.title.trim();
    if (title && (Array.from(title).length < 2 || Array.from(title).length > 100)) {
      this.setData({ error: '活动标题需为 2–100 个字' });
      return;
    }
    if (this.data.startAt.trim() && !/(?:Z|[+-]\d{2}:\d{2})$/.test(this.data.startAt.trim())) {
      this.setData({ error: '开始时间需含时区偏移' });
      return;
    }
    if (this.data.endAt.trim() && !/(?:Z|[+-]\d{2}:\d{2})$/.test(this.data.endAt.trim())) {
      this.setData({ error: '结束时间需含时区偏移' });
      return;
    }
    this.setData({ busy: true, error: '' });
    try {
      if (!this.pendingKey) this.pendingKey = await newIdempotencyKey('template-use');
      const input: { title?: string; startAt?: string; endAt?: string; groupId?: string } = {};
      if (title) input.title = title;
      if (this.data.startAt.trim()) input.startAt = this.data.startAt.trim();
      if (this.data.endAt.trim()) input.endAt = this.data.endAt.trim();
      if (this.data.groupId.trim()) input.groupId = this.data.groupId.trim();
      const activity = await templateService.createActivity(this.data.id, input, this.pendingKey);
      this.pendingKey = '';
      wx.redirectTo({ url: `${ROUTES.activityDetail}?id=${encodeURIComponent(activity.id)}` });
    } catch (error) {
      this.setData({ error: error instanceof AppError ? error.message : '创建草稿失败，请重试' });
    } finally {
      this.setData({ busy: false });
    }
  },
});
