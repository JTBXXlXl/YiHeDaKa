import { showModal, showToast } from '../../utils/ui-overlay';
import { ROUTES } from '../../constants/routes';
import { participationListHint } from '../../services/activities';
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

interface TaskRow extends PlanTask {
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
  publish: { title: '发布计划', content: '发布后不会自动发布下属活动。确定发布？' },
  end: {
    title: '结束计划',
    content: '结束后不再统计本计划完成进度，下属活动不会自动结束。确定结束？',
  },
  archive: { title: '归档计划', content: '归档后计划不再作为进行中容器。确定归档？' },
};

const TASK_PAGE_SIZE = 6;
/** 与 .task-row min-height 对齐，按单页条数占位 */
const TASK_ROW_HEIGHT_RPX = 102;

function displayDate(value: string): string {
  return value ? value.replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$1年$2月$3日') : '';
}

function mapTaskRow(task: PlanTask, groupId: string): TaskRow {
  return {
    ...task,
    statusLabel:
      task.status === 'DRAFT'
        ? '草稿'
        : task.status === 'PUBLISHED'
          ? '进行中'
          : task.status === 'ENDED'
            ? '已结束'
            : task.status,
    participationHint: participationListHint({
      groupId,
      openToMembers: task.openToMembers,
    }),
  };
}

function calendarDays(year: number, month: number) {
  const offset = new Date(year, month - 1, 1).getDay();
  const count = new Date(year, month, 0).getDate();
  return Array.from({ length: offset + count }, (_, index) => {
    const day = index - offset + 1;
    return { key: index, day: day > 0 ? String(day) : '', date: day > 0 ? `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}` : '' };
  });
}

Page({
  noticeTimer: undefined as ReturnType<typeof setTimeout> | undefined,
  /** 已拉取的活动分页缓存，避免重复请求同一页 */
  taskCache: [] as TaskRow[],
  taskNextPage: 1,
  taskTotalCached: 0,

  onUnload() {
    if (this.noticeTimer !== undefined) clearTimeout(this.noticeTimer);
  },

  showSuccessNotice(message: string) {
    if (this.noticeTimer !== undefined) clearTimeout(this.noticeTimer);
    this.setData({ notice: message });
    this.noticeTimer = setTimeout(() => {
      this.noticeTimer = undefined;
      if (this.data.notice === message) this.setData({ notice: '' });
    }, 3000);
  },

  data: {
    id: '',
    loading: true,
    error: '',
    notice: '',
    busy: false,
    plan: {} as Plan,
    statusLabel: '',
    rangeText: '',
    canManage: false,
    nextAction: '' as '' | 'publish' | 'end' | 'archive',
    nextActionLabel: '',
    nextActionHint: '',
    tasks: [] as TaskRow[],
    taskTotal: 0,
    tasksHasMore: false,
    tasksLoadingMore: false,
    taskListMinHeight: TASK_PAGE_SIZE * TASK_ROW_HEIGHT_RPX,
    editing: false,
    editName: '',
    editGoal: '',
    editStartDate: '',
    editEndDate: '',
    editStartDateText: '',
    editEndDateText: '',
    showCalendar: false,
    dateTarget: 'start' as 'start' | 'end',
    calendarYear: 2026,
    calendarMonth: 1,
    calendarDays: [] as ReturnType<typeof calendarDays>,
    weekdays: ['日', '一', '二', '三', '四', '五', '六'],
    draftDate: '',
    draftDateText: '',

    showTaskSheet: false,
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
      this.taskCache = [];
      this.taskNextPage = 1;
      this.taskTotalCached = 0;
      this.setData({
        plan,
        canManage,
        statusLabel: planStatusLabel(plan.status),
        rangeText: plan.endDate ? `${displayDate(plan.startDate)} ~ ${displayDate(plan.endDate)}` : `${displayDate(plan.startDate)} 起`,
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
            ? '发布后不会自动发布下属活动'
            : nextAction === 'end'
              ? '结束后不再统计本计划完成进度'
              : nextAction === 'archive'
                ? '归档后不再作为进行中容器'
                : '',
        tasks: [],
        taskTotal: plan.taskCount || 0,
        tasksHasMore: false,
        tasksLoadingMore: false,
        editName: plan.name,
        editGoal: plan.goal || '',
        editStartDate: plan.startDate,
        editStartDateText: displayDate(plan.startDate),
        editEndDate: plan.endDate || '',
        editEndDateText: displayDate(plan.endDate || ''),
      });
      wx.setNavigationBarTitle({ title: '计划详情' });
      await this.loadTasksPage(true);
    } catch (error) {
      this.setData({ error: errorText(error) });
    } finally {
      this.setData({ loading: false });
    }
  },

  async loadTasksPage(reset: boolean) {
    if (!this.data.id || this.data.tasksLoadingMore) return;
    if (!reset && !this.data.tasksHasMore) return;

    const page = reset ? 1 : this.taskNextPage;
    // 已缓存页：直接用本地数据，不重复打后端
    const cachedEnd = this.taskCache.length;
    const needed = page * TASK_PAGE_SIZE;
    if (!reset && cachedEnd >= needed) {
      this.setData({
        tasks: this.taskCache.slice(0, needed),
        tasksHasMore: needed < this.taskTotalCached,
      });
      this.taskNextPage = page + 1;
      return;
    }

    this.setData({ tasksLoadingMore: true });
    try {
      const result = await planService.listTasks(this.data.id, page, TASK_PAGE_SIZE);
      const mapped = (result.items || []).map((task) => mapTaskRow(task, this.data.plan.groupId));
      if (reset) {
        this.taskCache = mapped;
      } else {
        const seen = new Set(this.taskCache.map((item) => item.id));
        for (const row of mapped) {
          if (!seen.has(row.id)) this.taskCache.push(row);
        }
      }
      this.taskTotalCached = Number(result.total) || this.taskCache.length;
      this.taskNextPage = page + 1;
      this.setData({
        tasks: this.taskCache.slice(),
        taskTotal: this.taskTotalCached,
        tasksHasMore: this.taskCache.length < this.taskTotalCached,
      });
    } catch (error) {
      if (reset) {
        this.setData({ error: errorText(error), tasks: [], tasksHasMore: false });
      } else {
        this.showSuccessNotice(errorText(error));
      }
    } finally {
      this.setData({ tasksLoadingMore: false });
    }
  },

  onReachBottom() {
    if (!this.data.editing) void this.loadTasksPage(false);
  },

  openTask(event: WechatMiniprogram.TouchEvent) {
    const id = String(event.currentTarget.dataset.id || '');
    if (!id) return;
    const task = this.data.tasks.find((item) => item.id === id);
    const route = task?.status === 'DRAFT' ? ROUTES.activityCreate : ROUTES.activityDetail;
    this.openActivityPage(`${route}?id=${encodeURIComponent(id)}`);
  },

  openActivityPage(url: string) {
    const failed = (error: WechatMiniprogram.GeneralCallbackResult) => {
      const message = error.errMsg || '页面跳转失败';
      this.setData({ notice: `无法打开活动：${message}` });
      showToast({ title: '打开失败，请查看页面提示', icon: 'none' });
    };
    const replace = () => wx.redirectTo({ url, fail: failed });
    if (typeof getCurrentPages === 'function' && getCurrentPages().length >= 10) {
      replace();
      return;
    }
    wx.navigateTo({
      url,
      fail: (error) => {
        if (/limit exceed|page.*limit|webview.*limit/i.test(error.errMsg || '')) replace();
        else failed(error);
      },
    });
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
      editStartDateText: displayDate(this.data.plan.startDate),
      editEndDate: this.data.plan.endDate || '',
      editEndDateText: displayDate(this.data.plan.endDate || ''),
    });
  },

  onEditName(event: WechatMiniprogram.Input) {
    this.setData({ editName: event.detail.value });
  },
  onEditGoal(event: WechatMiniprogram.TextareaInput) {
    this.setData({ editGoal: event.detail.value });
  },
  openCalendar(event: WechatMiniprogram.TouchEvent) {
    const dateTarget = event.currentTarget.dataset.target === 'end' ? 'end' : 'start';
    const draftDate = (dateTarget === 'end' ? this.data.editEndDate : this.data.editStartDate) || this.data.editStartDate;
    const [calendarYear, calendarMonth] = draftDate.split('-').map(Number);
    this.setData({ showCalendar: true, dateTarget, draftDate, draftDateText: displayDate(draftDate), calendarYear, calendarMonth, calendarDays: calendarDays(calendarYear, calendarMonth) });
  },
  closeCalendar() { this.confirmDate(); },
  changeMonth(event: WechatMiniprogram.TouchEvent) {
    const date = new Date(this.data.calendarYear, this.data.calendarMonth - 1 + Number(event.currentTarget.dataset.step), 1);
    const calendarYear = date.getFullYear();
    const calendarMonth = date.getMonth() + 1;
    this.setData({ calendarYear, calendarMonth, calendarDays: calendarDays(calendarYear, calendarMonth) });
  },
  selectDate(event: WechatMiniprogram.TouchEvent) {
    const draftDate = String(event.currentTarget.dataset.date || '');
    if (draftDate) this.setData({ draftDate, draftDateText: displayDate(draftDate) });
  },
  confirmDate() {
    if (this.data.dateTarget === 'end' && this.data.draftDate < this.data.editStartDate) {
      showToast({ title: '结束日期不能早于开始日期', icon: 'none' });
      return;
    }
    if (this.data.dateTarget === 'start') {
      const clearEnd = Boolean(this.data.editEndDate && this.data.editEndDate < this.data.draftDate);
      this.setData({ editStartDate: this.data.draftDate, editStartDateText: displayDate(this.data.draftDate), ...(clearEnd ? { editEndDate: '', editEndDateText: '' } : {}), showCalendar: false, error: '' });
    } else {
      this.setData({ editEndDate: this.data.draftDate, editEndDateText: displayDate(this.data.draftDate), showCalendar: false, error: '' });
    }
  },
  clearEndDate() {
    this.setData({ editEndDate: '', editEndDateText: '' });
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
      this.showSuccessNotice('已保存');
    } catch (error) {
      this.setData({ notice: errorText(error) });
    } finally {
      this.setData({ busy: false });
    }
  },

  async confirmTransition() {
    const action = this.data.nextAction;
    if (!action || this.data.busy) return;
    if (action === 'publish') {
      await this.runTransition(action);
      return;
    }
    const copy = transitionCopy[action];
    showModal({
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
      this.showSuccessNotice('操作成功');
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

  noop() {},

  createTaskInPlan() {
    if (!this.data.canManage) return;
    this.setData({ showTaskSheet: false });
    this.openActivityPage(`${ROUTES.activityCreate}?groupId=${encodeURIComponent(this.data.plan.groupId)}&planId=${encodeURIComponent(this.data.id)}`);
  },
});
