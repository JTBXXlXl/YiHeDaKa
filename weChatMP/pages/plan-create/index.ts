import { showToast } from '../../utils/ui-overlay';
import { ROUTES } from '../../constants/routes';
import { AppError } from '../../services/http';
import { mapPlanError, planService, validatePlan } from '../../services/plans';
import { newIdempotencyKey } from '../../utils/idempotency';

function todayYmd(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function displayDate(value: string): string {
  return value ? value.replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$1年$2月$3日') : '';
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
  pendingKey: '',
  data: {
    groupId: '',
    name: '',
    goal: '',
    startDate: todayYmd(),
    endDate: '',
    startDateText: displayDate(todayYmd()),
    endDateText: '',
    showCalendar: false,
    dateTarget: 'start' as 'start' | 'end',
    calendarYear: 2026,
    calendarMonth: 1,
    calendarDays: [] as ReturnType<typeof calendarDays>,
    weekdays: ['日', '一', '二', '三', '四', '五', '六'],
    draftDate: '',
    draftDateText: '',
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
  openCalendar(event: WechatMiniprogram.TouchEvent) {
    const dateTarget = event.currentTarget.dataset.target === 'end' ? 'end' : 'start';
    const draftDate = (dateTarget === 'end' ? this.data.endDate : this.data.startDate) || this.data.startDate;
    const [calendarYear, calendarMonth] = draftDate.split('-').map(Number);
    this.setData({ showCalendar: true, dateTarget, draftDate, draftDateText: displayDate(draftDate), calendarYear, calendarMonth, calendarDays: calendarDays(calendarYear, calendarMonth) });
  },
  closeCalendar() { this.confirmDate(); },
  noop() {},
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
    if (this.data.dateTarget === 'end' && this.data.draftDate < this.data.startDate) {
      showToast({ title: '结束日期不能早于开始日期', icon: 'none' });
      return;
    }
    this.pendingKey = '';
    if (this.data.dateTarget === 'start') {
      const clearEnd = Boolean(this.data.endDate && this.data.endDate < this.data.draftDate);
      this.setData({ startDate: this.data.draftDate, startDateText: displayDate(this.data.draftDate), ...(clearEnd ? { endDate: '', endDateText: '' } : {}), showCalendar: false, error: '' });
    } else {
      this.setData({ endDate: this.data.draftDate, endDateText: displayDate(this.data.draftDate), showCalendar: false, error: '' });
    }
  },
  clearEndDate() {
    this.pendingKey = '';
    this.setData({ endDate: '', endDateText: '' });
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
      if (!this.pendingKey) this.pendingKey = await newIdempotencyKey();
      const plan = await planService.create(this.data.groupId, input, this.pendingKey);
      this.pendingKey = '';
      let publishedId = plan.id;
      try {
        const published = await planService.transition(plan.id, 'publish');
        publishedId = published.id || plan.id;
      } catch (publishError) {
        // 已创建成功但发布失败：进入详情页，用户可再点发布
        showToast({
          title: publishError instanceof AppError ? mapPlanError(publishError) : '已创建，发布失败请在详情页重试',
          icon: 'none',
        });
        wx.redirectTo({ url: `${ROUTES.planDetail}?id=${encodeURIComponent(plan.id)}` });
        return;
      }
      wx.redirectTo({ url: `${ROUTES.planDetail}?id=${encodeURIComponent(publishedId)}` });
    } catch (error) {
      this.setData({
        error: error instanceof AppError ? mapPlanError(error) : '创建失败，请重试',
      });
    } finally {
      this.setData({ submitting: false });
    }
  },
});
