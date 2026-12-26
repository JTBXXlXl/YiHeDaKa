import { ROUTES } from '../../constants/routes';
import {
  emptyBoardCopy,
  formatDurationMs,
  formatPeriodLabel,
  mapPersonalReadingError,
  personalReadingCopy,
  personalReadingService,
  shiftPeriod,
  toIsoWeekPeriod,
  toMonthPeriod,
} from '../../services/personal-reading';
import type { LeaderboardPeriodType } from '../../services/leaderboard';
import { authStore } from '../../stores/auth';

interface MetricView {
  key: string;
  label: string;
  value: string;
  hint?: string;
}

Page({
  fetchSeq: 0,
  data: {
    title: personalReadingCopy.statsTitle,
    subtitle: personalReadingCopy.statsSubtitle,
    scopeLabel: personalReadingCopy.statsScope,
    periodType: 'WEEK' as LeaderboardPeriodType,
    period: toIsoWeekPeriod(),
    periodLabel: formatPeriodLabel('WEEK', toIsoWeekPeriod()),
    metricVersion: 0,
    metrics: [] as MetricView[],
    loading: true,
    error: '',
    emptyHint: personalReadingCopy.emptyWeek,
  },

  onShow() {
    if (!authStore.getState().isAuthenticated) {
      this.setData({
        loading: false,
        error: personalReadingCopy.unauthorized,
        metrics: [],
      });
      return;
    }
    void this.load();
  },

  switchPeriodType(event: WechatMiniprogram.TouchEvent) {
    const type = event.currentTarget.dataset.type as LeaderboardPeriodType;
    if (type !== 'WEEK' && type !== 'MONTH') return;
    if (type === this.data.periodType) return;
    const period = type === 'WEEK' ? toIsoWeekPeriod() : toMonthPeriod();
    this.setData({
      periodType: type,
      period,
      periodLabel: formatPeriodLabel(type, period),
      emptyHint: emptyBoardCopy(type),
      metrics: [],
    });
    void this.load();
  },

  prevPeriod() {
    const period = shiftPeriod(this.data.periodType, this.data.period, -1);
    this.setData({
      period,
      periodLabel: formatPeriodLabel(this.data.periodType, period),
      metrics: [],
    });
    void this.load();
  },

  nextPeriod() {
    const period = shiftPeriod(this.data.periodType, this.data.period, 1);
    this.setData({
      period,
      periodLabel: formatPeriodLabel(this.data.periodType, period),
      metrics: [],
    });
    void this.load();
  },

  reload() {
    void this.load();
  },

  async load() {
    const seq = ++this.fetchSeq;
    const period = this.data.period;
    const periodType = this.data.periodType;
    this.setData({ loading: true, error: '' });
    try {
      const stat = await personalReadingService.getStat(period);
      if (seq !== this.fetchSeq) return;
      const metrics: MetricView[] = [
        {
          key: 'completedDays',
          label: '完成日',
          value: String(stat.completedDays ?? 0),
          hint: '有效打卡记录',
        },
        {
          key: 'leaderboardCompletedDays',
          label: '计榜完成日',
          value: String(stat.leaderboardCompletedDays ?? 0),
          hint: '按排行规则统计',
        },
        {
          key: 'bookCount',
          label: '去重书本',
          value: String(stat.bookCount ?? 0),
        },
        {
          key: 'recordingCount',
          label: '有效录音',
          value: String(stat.recordingCount ?? 0),
        },
        {
          key: 'recordingDuration',
          label: '录音总时长',
          value: formatDurationMs(stat.recordingDurationMs),
        },
      ];
      this.setData({
        metrics,
        metricVersion: stat.metricVersion || 0,
        periodLabel: formatPeriodLabel(periodType, period),
        error: '',
      });
    } catch (error) {
      if (seq !== this.fetchSeq) return;
      this.setData({ error: mapPersonalReadingError(error), metrics: [] });
    } finally {
      if (seq === this.fetchSeq) this.setData({ loading: false });
    }
  },

  openGlobal() {
    wx.navigateTo({ url: ROUTES.globalLeaderboard });
  },
});
