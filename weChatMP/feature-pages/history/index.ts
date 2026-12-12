import { activityService, Activity } from '../../services/activities';
import {
  checkinHistoryService,
  formatHistoryTime,
  historyAudioBadge,
  historyBookLabel,
  historyDiaryTitle,
  resolvePreviewUrl,
  statusLabel,
  type HistoryDay,
  type HistoryRecord,
  type HistoryScope,
} from '../../services/checkin-history';
import { AppError } from '../../services/http';
import {
  buildMonthGrid,
  buildYearMonthCards,
  formatYearMonth,
  mapStatisticsError,
  pickDefaultYear,
  shiftYear,
  shiftYearMonth,
  statisticsService,
  summarizeMonthMetrics,
  summarizeYearMetrics,
  validateYear,
  validateYearMonth,
  weekdayLabels,
  yearHasSignal,
  type CalendarCell,
  type MonthSummary,
  type YearMonthCard,
} from '../../services/statistics';
import { ROUTES } from '../../constants/routes';
import { authStore } from '../../stores/auth';

interface RecordView extends HistoryRecord {
  statusLabel: string;
  timeLabel: string;
  thumbUrl: string;
  bookLabel: string;
  audioBadge: string;
  placeholderLabel: string;
  diaryTitle: string;
}

type ViewMode = 'day' | 'month' | 'year';

function isStatsMode(mode: ViewMode): boolean {
  return mode === 'month' || mode === 'year';
}

Page({
  data: {
    loading: true,
    loadingMore: false,
    error: '',
    viewMode: 'month' as ViewMode,
    scopeIndex: 0,
    scopeLabels: ['只看我的', '可见范围内'],
    scopeValues: ['OWN', 'VISIBLE'] as HistoryScope[],
    scope: 'OWN' as HistoryScope,
    activityIndex: 0,
    activityLabels: ['全部活动'] as string[],
    activityIds: [''] as string[],
    activityId: '',
    days: [] as HistoryDay[],
    dayPage: 1,
    hasMoreDays: false,
    selectedDate: '',
    records: [] as RecordView[],
    recordTotal: 0,
    recordPage: 1,
    hasMoreRecords: false,
    year: 0,
    month: 0,
    monthLabel: '',
    weekdayLabels: weekdayLabels(),
    calendarCells: [] as CalendarCell[],
    metrics: [] as Array<{ key: string; label: string; value: string }>,
    summary: null as MonthSummary | null,
    availableYears: [] as number[],
    yearLabels: [] as string[],
    yearIndex: 0,
    yearMonthCards: [] as YearMonthCard[],
    yearEmpty: false,
    yearQuiet: false,
    activeMonths: 0,
  },

  onLoad() {
  },

  onShow() {
    if (!authStore.getState().isAuthenticated) {
      wx.navigateTo({ url: ROUTES.login });
      return;
    }
    if (!this.data.year) {
      const now = new Date();
      this.setData({ year: now.getFullYear(), month: now.getMonth() + 1 });
    }
    void this.bootstrap();
  },

  async bootstrap() {
    this.setData({ loading: true, error: '' });
    try {
      await this.loadActivities();
      if (this.data.viewMode === 'year') await this.loadYear();
      else if (this.data.viewMode === 'month') await this.loadMonth();
      else await this.loadDays(true);
    } catch (error) {
      this.setData({
        error: isStatsMode(this.data.viewMode)
          ? mapStatisticsError(error)
          : error instanceof AppError
            ? error.message
            : '加载历史失败，请重试',
      });
    } finally {
      this.setData({ loading: false });
    }
  },

  async loadActivities() {
    try {
      const page = await activityService.list(1);
      const labels = ['全部活动'];
      const ids = [''];
      (page.items || []).forEach((item: Activity) => {
        if (item.type !== 'CHECKIN') return;
        if (item.status === 'DRAFT') return;
        labels.push(item.title);
        ids.push(item.id);
      });
      let activityIndex = ids.indexOf(this.data.activityId);
      if (activityIndex < 0) activityIndex = 0;
      this.setData({
        activityLabels: labels,
        activityIds: ids,
        activityIndex,
        activityId: ids[activityIndex] || '',
      });
    } catch {
      // filter is optional
    }
  },

  async loadYearOptions(preferredYear?: number) {
    const result = await statisticsService.years(this.data.activityId || undefined);
    const availableYears = result.years || [];
    const year = pickDefaultYear(availableYears, preferredYear ?? this.data.year);
    const yearLabels = availableYears.map((item) => `${item}年`);
    const yearIndex = year == null ? 0 : Math.max(0, availableYears.indexOf(year));
    this.setData({
      availableYears,
      yearLabels,
      yearIndex,
      year: year || this.data.year || new Date().getFullYear(),
      yearEmpty: availableYears.length === 0,
    });
    return year;
  },

  async loadYear() {
    const selected = await this.loadYearOptions(this.data.year || undefined);
    if (selected == null) {
      this.setData({
        yearEmpty: true,
        yearQuiet: false,
        yearMonthCards: [],
        metrics: [],
        summary: null,
        activeMonths: 0,
        selectedDate: '',
        records: [],
        recordTotal: 0,
        hasMoreRecords: false,
      });
      return;
    }
    const invalid = validateYear(selected);
    if (invalid) {
      this.setData({ error: invalid });
      return;
    }
    const overview = await statisticsService.year(selected, this.data.activityId || undefined);
    this.setData({
      year: overview.year,
      yearMonthCards: buildYearMonthCards(overview.months),
      summary: overview.summary,
      activeMonths: overview.activeMonths,
      metrics: summarizeYearMetrics(overview.summary, overview.activeMonths),
      yearEmpty: false,
      yearQuiet: !yearHasSignal(overview.summary, overview.activeMonths),
      selectedDate: '',
      records: [],
      recordTotal: 0,
      hasMoreRecords: false,
    });
  },

  async loadMonth() {
    const invalid = validateYearMonth(this.data.year, this.data.month);
    if (invalid) {
      this.setData({ error: invalid });
      return;
    }
    const calendar = await statisticsService.monthCalendar(
      this.data.year,
      this.data.month,
      this.data.activityId || undefined,
    );
    const cells = buildMonthGrid(calendar.year, calendar.month, calendar.days);
    const selectedDate =
      this.data.selectedDate && cells.some((cell) => cell.date === this.data.selectedDate)
        ? this.data.selectedDate
        : '';
    this.setData({
      year: calendar.year,
      month: calendar.month,
      monthLabel: formatYearMonth(calendar.year, calendar.month),
      calendarCells: cells,
      summary: calendar.summary,
      metrics: summarizeMonthMetrics(calendar.summary),
      selectedDate,
      records: selectedDate ? this.data.records : [],
      recordTotal: selectedDate ? this.data.recordTotal : 0,
      hasMoreRecords: selectedDate ? this.data.hasMoreRecords : false,
    });
    if (selectedDate) await this.loadRecords(selectedDate, true);
  },

  async loadDays(reset: boolean) {
    const page = reset ? 1 : this.data.dayPage + 1;
    const result = await checkinHistoryService.days({
      activityId: this.data.activityId || undefined,
      scope: this.data.scope,
      page,
      pageSize: 20,
    });
    const days = reset ? result.items : this.data.days.concat(result.items);
    const selectedDate = reset
      ? result.items[0]?.date || ''
      : this.data.selectedDate || result.items[0]?.date || '';
    this.setData({
      days,
      dayPage: result.page,
      hasMoreDays: result.hasMore,
      selectedDate,
    });
    if (selectedDate) await this.loadRecords(selectedDate, true);
    else this.setData({ records: [], recordTotal: 0, hasMoreRecords: false });
  },

  async loadRecords(date: string, reset: boolean) {
    const page = reset ? 1 : this.data.recordPage + 1;
    const result = await checkinHistoryService.day(date, {
      activityId: this.data.activityId || undefined,
      scope: isStatsMode(this.data.viewMode) ? 'OWN' : this.data.scope,
      page,
      pageSize: 20,
    });
    const mapped: RecordView[] = result.items.map((item) => {
      const audioBadge = historyAudioBadge(item.audio);
      return {
        ...item,
        statusLabel: statusLabel(item.status),
        timeLabel: formatHistoryTime(item.submittedAt),
        thumbUrl: '',
        bookLabel: historyBookLabel(item.bookTitle),
        audioBadge,
        placeholderLabel: audioBadge ? '录音' : item.fileCount ? '附件' : '文字',
        diaryTitle: historyDiaryTitle(item.title),
      };
    });
    const records = reset ? mapped : this.data.records.concat(mapped);
    this.setData({
      records,
      recordTotal: result.total,
      recordPage: result.page,
      hasMoreRecords: result.page * result.pageSize < result.total,
    });
    void this.fillThumbnails(mapped);
  },

  async fillThumbnails(items: RecordView[]) {
    await Promise.all(
      items.map(async (item) => {
        if (!item.thumbnailFileId) return;
        try {
          const thumbUrl = await resolvePreviewUrl(item.thumbnailFileId);
          const records = this.data.records.map((entry) =>
            entry.id === item.id ? { ...entry, thumbUrl } : entry,
          );
          this.setData({ records });
        } catch {
          // deleted or unauthorized files stay without thumb
        }
      }),
    );
  },

  switchView(event: WechatMiniprogram.TouchEvent) {
    const mode = (event.currentTarget.dataset.mode || 'month') as ViewMode;
    if (mode === this.data.viewMode) return;
    this.setData({
      viewMode: mode,
      selectedDate: '',
      records: [],
      recordTotal: 0,
      hasMoreRecords: false,
      error: '',
    });
    void this.reload();
  },

  onScopeChange(event: WechatMiniprogram.PickerChange) {
    const scopeIndex = Number(event.detail.value) || 0;
    this.setData({
      scopeIndex,
      scope: this.data.scopeValues[scopeIndex] || 'OWN',
    });
    void this.reload();
  },

  onActivityChange(event: WechatMiniprogram.PickerChange) {
    const activityIndex = Number(event.detail.value) || 0;
    this.setData({
      activityIndex,
      activityId: this.data.activityIds[activityIndex] || '',
      selectedDate: '',
      records: [],
    });
    void this.reload();
  },

  prevMonth() {
    const next = shiftYearMonth(this.data.year, this.data.month, -1);
    this.setData({ ...next, selectedDate: '', records: [] });
    void this.reload();
  },

  nextMonth() {
    const next = shiftYearMonth(this.data.year, this.data.month, 1);
    this.setData({ ...next, selectedDate: '', records: [] });
    void this.reload();
  },

  prevYear() {
    if (!this.data.availableYears.length) return;
    const current = this.data.year;
    const older = this.data.availableYears.filter((year) => year < current);
    const next = older[0] || shiftYear(current, -1);
    if (!this.data.availableYears.includes(next)) return;
    this.setData({ year: next, selectedDate: '', records: [] });
    void this.reload();
  },

  nextYear() {
    if (!this.data.availableYears.length) return;
    const current = this.data.year;
    const newer = this.data.availableYears.filter((year) => year > current).sort((a, b) => a - b);
    const next = newer[0];
    if (!next) return;
    this.setData({ year: next, selectedDate: '', records: [] });
    void this.reload();
  },

  onMonthPick(event: WechatMiniprogram.PickerChange) {
    const value = String(event.detail.value || '');
    const match = /^(\d{4})-(\d{2})$/.exec(value);
    if (!match) return;
    this.setData({
      year: Number(match[1]),
      month: Number(match[2]),
      selectedDate: '',
      records: [],
    });
    void this.reload();
  },

  onYearPick(event: WechatMiniprogram.PickerChange) {
    const yearIndex = Number(event.detail.value) || 0;
    const year = this.data.availableYears[yearIndex];
    if (!year) return;
    this.setData({ yearIndex, year, selectedDate: '', records: [] });
    void this.reload();
  },

  openMonthFromYear(event: WechatMiniprogram.TouchEvent) {
    const month = Number(event.currentTarget.dataset.month);
    if (!Number.isInteger(month) || month < 1 || month > 12) return;
    this.setData({
      viewMode: 'month',
      month,
      selectedDate: '',
      records: [],
      recordTotal: 0,
      hasMoreRecords: false,
      error: '',
    });
    void this.reload();
  },

  async reload() {
    this.setData({ loading: true, error: '' });
    try {
      if (this.data.viewMode === 'year') await this.loadYear();
      else if (this.data.viewMode === 'month') await this.loadMonth();
      else await this.loadDays(true);
    } catch (error) {
      this.setData({
        error: isStatsMode(this.data.viewMode)
          ? mapStatisticsError(error)
          : error instanceof AppError
            ? error.message
            : '加载失败，请重试',
      });
    } finally {
      this.setData({ loading: false });
    }
  },

  selectDay(event: WechatMiniprogram.TouchEvent) {
    const date = event.currentTarget.dataset.date as string;
    if (!date || date === this.data.selectedDate) return;
    this.setData({ selectedDate: date, records: [] });
    void this.loadRecords(date, true).catch((error) => {
      this.setData({
        error: error instanceof AppError ? error.message : '加载日记录失败',
      });
    });
  },

  selectCalendarDay(event: WechatMiniprogram.TouchEvent) {
    const date = event.currentTarget.dataset.date as string;
    const selectable = Boolean(event.currentTarget.dataset.selectable);
    if (!date || !selectable) return;
    if (date === this.data.selectedDate) return;
    this.setData({ selectedDate: date, records: [], error: '' });
    void this.loadRecords(date, true).catch((error) => {
      this.setData({
        error: error instanceof AppError ? error.message : '加载日记录失败',
      });
    });
  },

  async loadMoreDays() {
    if (!this.data.hasMoreDays || this.data.loadingMore) return;
    this.setData({ loadingMore: true });
    try {
      await this.loadDays(false);
    } catch (error) {
      this.setData({
        error: error instanceof AppError ? error.message : '加载更多失败',
      });
    } finally {
      this.setData({ loadingMore: false });
    }
  },

  async loadMoreRecords() {
    if (!this.data.hasMoreRecords || !this.data.selectedDate || this.data.loadingMore) return;
    this.setData({ loadingMore: true });
    try {
      await this.loadRecords(this.data.selectedDate, false);
    } catch (error) {
      this.setData({
        error: error instanceof AppError ? error.message : '加载更多失败',
      });
    } finally {
      this.setData({ loadingMore: false });
    }
  },

  openRecord(event: WechatMiniprogram.TouchEvent) {
    const id = event.currentTarget.dataset.id as string;
    if (!id) return;
    wx.navigateTo({ url: `${ROUTES.checkinDetail}?id=${encodeURIComponent(id)}` });
  },
});
