import { ROUTES } from '../../constants/routes';
import {
  activityService,
  formatRuleVersionHint,
  participationListHint,
  type Activity,
} from '../../services/activities';
import { AppError } from '../../services/http';
import { groupService } from '../../services/groups';
import {
  allowedPlanTransitions,
  mapPlanError,
  planService,
  planStatusLabel,
  validatePlan,
  type Plan,
  type PlanTask,
} from '../../services/plans';
import { authStore } from '../../stores/auth';
import {
  completionProgressLabel,
  completionService,
  completionStateLabel,
  completionToneClass,
  mapCompletionError,
  shouldShowCompletionBadge,
} from '../../services/completion';
import { harvestSubscribeQuota } from '../../services/reminders';

interface TaskRow extends PlanTask {
  requiredLabel: string;
  statusLabel: string;
  participationHint: string;
}

function errorText(error: unknown): string {
  if (error instanceof AppError) return mapPlanError(error);
  return '加载失败，请检查网络后重试';
}

function isPlanManager(plan: Plan, myRole?: string | null): boolean {
  if (myRole === 'OWNER') return true;
  if (myRole !== 'ADMIN') return false;
  const userId = authStore.getState().user?.id;
  return Boolean(userId && userId === plan.creatorId);
}

const transitionCopy = {
  publish: { title: '发布计划', content: '发布后不会自动发布下属任务。确定发布？' },
  end: {
    title: '结束计划',
    content: '结束后不再统计本计划完成进度，下属任务不会自动结束。确定结束？',
  },
  archive: { title: '归档计划', content: '归档后计划不再作为进行中容器。确定归档？' },
};

Page({
  data: {
    id: '',
    loading: true,
    error: '',
    notice: '',
    busy: false,
    plan: {} as Plan,
    statusLabel: '',
    rangeText: '',
    ruleVersionHint: '',
    canManage: false,
    nextAction: '' as '' | 'publish' | 'end' | 'archive',
    nextActionLabel: '',
    nextActionHint: '',
    tasks: [] as TaskRow[],
    editing: false,
    editName: '',
    editGoal: '',
    editStartDate: '',
    editEndDate: '',
    showTaskSheet: false,
    showBind: false,
    bindCandidates: [] as Activity[],
    bindLoading: false,
    showCompletion: false,
    completionLabel: '',
    completionProgress: '',
    completionTone: '',
    completionDate: '',
  },

  onLoad(options: { id?: string }) {
    this.setData({ id: options.id || '' });
    void this.load();
  },

  onShow() {
    if (this.data.id && this.data.plan.id) void this.load();
  },

  async load() {
    if (!this.data.id) {
      this.setData({ loading: false, error: '缺少计划 ID' });
      return;
    }
    this.setData({ loading: true, error: '' });
    try {
      const plan = await planService.get(this.data.id);
      let canManage = false;
      try {
        const group = await groupService.get(plan.groupId);
        canManage = isPlanManager(plan, group.myRole);
      } catch {
        canManage = false;
      }
      const nextAction = canManage ? allowedPlanTransitions(plan.status)[0] || '' : '';
      const tasks = (plan.tasks || []).map((task) => ({
        ...task,
        requiredLabel: task.requiredInPlan ? '必做' : '选做',
        statusLabel:
          task.status === 'DRAFT'
            ? '草稿'
            : task.status === 'PUBLISHED'
              ? '进行中'
              : task.status === 'ENDED'
                ? '已结束'
                : task.status,
        // 计划任务均属圈子；无 groupId 字段时按群组任务处理
        participationHint: participationListHint({
          groupId: plan.groupId,
          openToMembers: task.openToMembers,
        }),
      }));
      this.setData({
        plan,
        canManage,
        statusLabel: planStatusLabel(plan.status),
        rangeText: plan.endDate ? `${plan.startDate} ~ ${plan.endDate}` : `${plan.startDate} 起`,
        ruleVersionHint: formatRuleVersionHint(plan.ruleVersion, plan.ruleEffectiveAt),
        nextAction,
        nextActionLabel:
          nextAction === 'publish'
            ? '发布计划'
            : nextAction === 'end'
              ? '结束计划'
              : nextAction === 'archive'
                ? '归档计划'
                : '',
        nextActionHint:
          nextAction === 'publish'
            ? '发布后不会自动发布下属任务'
            : nextAction === 'end'
              ? '结束后不再统计本计划完成进度'
              : nextAction === 'archive'
                ? '归档后不再作为进行中容器'
                : '',
        tasks,
        editName: plan.name,
        editGoal: plan.goal || '',
        editStartDate: plan.startDate,
        editEndDate: plan.endDate || '',
      });
      wx.setNavigationBarTitle({ title: '计划详情' });
      if (plan.status === 'PUBLISHED' || plan.status === 'ENDED') {
        void this.loadCompletion();
      } else {
        this.setData({
          showCompletion: false,
          completionLabel: '',
          completionProgress: '',
          completionTone: '',
          completionDate: '',
        });
      }
    } catch (error) {
      this.setData({ error: errorText(error) });
    } finally {
      this.setData({ loading: false });
    }
  },

  async loadCompletion() {
    if (!this.data.id) return;
    try {
      const status = await completionService.plan(this.data.id);
      this.setData({
        showCompletion: shouldShowCompletionBadge(status.state),
        completionLabel: completionStateLabel(status.state, 'PLAN'),
        completionProgress: completionProgressLabel(status),
        completionTone: completionToneClass(status.state),
        completionDate: status.businessDate || '',
      });
    } catch (error) {
      this.setData({
        showCompletion: false,
        completionLabel: '',
        completionProgress: mapCompletionError(error),
        completionTone: 'completion--muted',
        completionDate: '',
      });
    }
  },

  openTask(event: WechatMiniprogram.TouchEvent) {
    const id = event.currentTarget.dataset.id as string;
    if (id) wx.navigateTo({ url: `${ROUTES.activityDetail}?id=${encodeURIComponent(id)}` });
  },

  startEdit() {
    if (!this.data.canManage || this.data.plan.status === 'ENDED' || this.data.plan.status === 'ARCHIVED') {
      return;
    }
    this.setData({ editing: true, notice: '', error: '' });
  },

  cancelEdit() {
    this.setData({
      editing: false,
      editName: this.data.plan.name,
      editGoal: this.data.plan.goal || '',
      editStartDate: this.data.plan.startDate,
      editEndDate: this.data.plan.endDate || '',
    });
  },

  onEditName(event: WechatMiniprogram.Input) {
    this.setData({ editName: event.detail.value });
  },
  onEditGoal(event: WechatMiniprogram.TextareaInput) {
    this.setData({ editGoal: event.detail.value });
  },
  onEditStart(event: WechatMiniprogram.PickerChange) {
    this.setData({ editStartDate: String(event.detail.value) });
  },
  onEditEnd(event: WechatMiniprogram.PickerChange) {
    this.setData({ editEndDate: String(event.detail.value) });
  },

  async saveEdit() {
    if (!this.data.canManage || this.data.busy) return;
    const input = {
      name: this.data.editName.trim(),
      goal: this.data.editGoal.trim(),
      startDate: this.data.editStartDate,
      endDate: this.data.editEndDate || null,
      timezone: this.data.plan.timezone || 'Asia/Shanghai',
    };
    const invalid = validatePlan({
      name: input.name,
      goal: input.goal,
      startDate: input.startDate,
      endDate: input.endDate || undefined,
      timezone: input.timezone,
    });
    if (invalid) {
      this.setData({ notice: invalid });
      return;
    }
    this.setData({ busy: true, notice: '' });
    try {
      await planService.update(this.data.id, input);
      this.setData({ editing: false });
      await this.load();
      this.setData({ notice: '已保存' });
    } catch (error) {
      this.setData({ notice: errorText(error) });
    } finally {
      this.setData({ busy: false });
    }
  },

  async confirmTransition() {
    const action = this.data.nextAction;
    if (!action || this.data.busy) return;
    const copy = transitionCopy[action];
    await harvestSubscribeQuota();
    wx.showModal({
      title: copy.title,
      content: copy.content,
      success: (res) => {
        if (res.confirm) void this.runTransition(action);
      },
    });
  },

  async runTransition(action: 'publish' | 'end' | 'archive') {
    this.setData({ busy: true, notice: '' });
    try {
      await planService.transition(this.data.id, action);
      await this.load();
      this.setData({ notice: '操作成功' });
    } catch (error) {
      this.setData({ notice: errorText(error) });
    } finally {
      this.setData({ busy: false });
    }
  },

  openTaskSheet() {
    if (!this.data.canManage || this.data.editing || this.data.showTaskSheet) return;
    // 延后打开，避免同一次点击穿透到遮罩立刻关闭
    setTimeout(() => {
      if (!this.data.canManage || this.data.editing) return;
      this.setData({ showTaskSheet: true, notice: '' });
    }, 50);
  },

  closeTaskSheet() {
    this.setData({ showTaskSheet: false });
  },

  async openBindPanel() {
    if (!this.data.canManage || this.data.busy) return;
    this.setData({ showTaskSheet: false, showBind: true, bindLoading: true, notice: '' });
    try {
      const result = await activityService.list(1, undefined, 50, undefined, this.data.plan.groupId);
      const bound = new Set((this.data.plan.tasks || []).map((t) => t.id));
      const candidates = result.items.filter(
        (item) =>
          item.type === 'CHECKIN' &&
          !item.planId &&
          !bound.has(item.id) &&
          item.status !== 'ARCHIVED',
      );
      this.setData({ bindCandidates: candidates });
    } catch (error) {
      this.setData({ notice: errorText(error), showBind: false });
    } finally {
      this.setData({ bindLoading: false });
    }
  },

  closeBind() {
    this.setData({ showBind: false });
  },

  noop() {},

  async bindTask(event: WechatMiniprogram.TouchEvent) {
    const activityId = event.currentTarget.dataset.id as string;
    if (!activityId || this.data.busy) return;
    this.setData({ busy: true, notice: '' });
    try {
      await harvestSubscribeQuota();
      await planService.bind(this.data.id, activityId, true);
      this.setData({ showBind: false });
      await this.load();
      this.setData({ notice: '已加入计划（默认必做）' });
    } catch (error) {
      this.setData({ notice: errorText(error) });
    } finally {
      this.setData({ busy: false });
    }
  },

  async toggleRequired(event: WechatMiniprogram.TouchEvent) {
    if (!this.data.canManage || this.data.busy) return;
    const activityId = event.currentTarget.dataset.id as string;
    const requiredRaw = event.currentTarget.dataset.required;
    const required = requiredRaw === true || requiredRaw === 'true';
    if (!activityId) return;
    this.setData({ busy: true, notice: '' });
    try {
      await planService.setRequired(this.data.id, activityId, !required);
      await this.load();
    } catch (error) {
      this.setData({ notice: errorText(error) });
    } finally {
      this.setData({ busy: false });
    }
  },

  unbindTask(event: WechatMiniprogram.TouchEvent) {
    if (!this.data.canManage || this.data.busy) return;
    const activityId = event.currentTarget.dataset.id as string;
    if (!activityId) return;
    wx.showModal({
      title: '移出任务',
      content: '移出后任务变为独立任务，历史打卡保留。确定移出？',
      success: (res) => {
        if (!res.confirm) return;
        void this.runUnbind(activityId);
      },
    });
  },

  async runUnbind(activityId: string) {
    this.setData({ busy: true, notice: '' });
    try {
      await planService.unbind(this.data.id, activityId);
      await this.load();
      this.setData({ notice: '已移出计划' });
    } catch (error) {
      this.setData({ notice: errorText(error) });
    } finally {
      this.setData({ busy: false });
    }
  },

  createTaskInPlan() {
    if (!this.data.canManage) return;
    this.setData({ showTaskSheet: false });
    wx.navigateTo({
      url: `${ROUTES.activityCreate}?groupId=${encodeURIComponent(this.data.plan.groupId)}&planId=${encodeURIComponent(this.data.id)}`,
    });
  },
});
