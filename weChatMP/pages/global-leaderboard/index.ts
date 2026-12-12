import {
  emptyBoardCopy,
  formatGlobalValue,
  formatPeriodLabel,
  mapPersonalReadingError,
  metricForGlobalTab,
  personalReadingCopy,
  personalReadingService,
  toIsoWeekPeriod,
  toMonthPeriod,
  type GlobalLeaderboardEntry,
  type GlobalLeaderboardMetric,
  type GlobalMetricTab,
} from '../../services/personal-reading';
import {
  rankMedalSrcOf,
  rankTierClassOf,
  type LeaderboardPeriodType,
} from '../../services/leaderboard';
import { authStore } from '../../stores/auth';

const PAGE_SIZE = 10;

interface RowView extends GlobalLeaderboardEntry {
  displayName: string;
  valueLabel: string;
  isMe: boolean;
  rankLabel: string;
  rankTierClass: string;
  rankMedalSrc: string;
  flashing: boolean;
}

interface MetricTabView {
  key: GlobalMetricTab;
  label: string;
  showDivider: boolean;
}

Page({
  fetchSeq: 0,
  flashTimer: 0 as ReturnType<typeof setTimeout> | 0,
  data: {
    title: personalReadingCopy.globalTitle,
    metricTabs: [
      { key: 'COMPLETED_DAYS', label: '打卡', showDivider: true },
      { key: 'RECORDING_DURATION', label: '阅读', showDivider: true },
      { key: 'BOOK_COUNT', label: '读书', showDivider: false },
    ] as MetricTabView[],
    metricTab: 'COMPLETED_DAYS' as GlobalMetricTab,
    metric: 'WEEKLY_CHECKIN' as GlobalLeaderboardMetric,
    periodType: 'WEEK' as LeaderboardPeriodType,
    period: toIsoWeekPeriod(),
    periodLabel: formatPeriodLabel('WEEK', toIsoWeekPeriod()),
    metricVersion: 0,
    participating: false,
    participateBusy: false,
    locateBusy: false,
    myRank: 0,
    myRankLabel: '—',
    rows: [] as RowView[],
    page: 1,
    hasMore: false,
    loading: true,
    listLoading: false,
    error: '',
    emptyText: personalReadingCopy.emptyBoard,
  },

  onUnload() {
    if (this.flashTimer) clearTimeout(this.flashTimer);
  },

  onShow() {
    if (!authStore.getState().isAuthenticated) {
      this.setData({
        loading: false,
        error: personalReadingCopy.unauthorized,
        rows: [],
        myRank: 0,
        myRankLabel: '—',
      });
      return;
    }
    this.applyLatestPeriod(this.data.periodType);
    void this.bootstrap();
  },

  applyLatestPeriod(periodType: LeaderboardPeriodType) {
    const period = periodType === 'WEEK' ? toIsoWeekPeriod() : toMonthPeriod();
    const metric = metricForGlobalTab(this.data.metricTab, periodType);
    this.setData({
      periodType,
      period,
      metric,
      periodLabel: formatPeriodLabel(periodType, period),
      emptyText: emptyBoardCopy(periodType),
    });
  },

  async bootstrap() {
    this.setData({ loading: true, error: '' });
    try {
      const part = await personalReadingService.getParticipation();
      this.setData({ participating: Boolean(part.enabled) });
      await this.fetchBoard(1);
    } catch (error) {
      this.setData({ error: mapPersonalReadingError(error) });
    } finally {
      this.setData({ loading: false });
    }
  },

  reload() {
    void this.bootstrap();
  },

  async onParticipateChange(event: WechatMiniprogram.SwitchChange) {
    const enabled = Boolean(event.detail.value);
    const previous = this.data.participating;
    this.setData({
      participating: enabled,
      participateBusy: true,
    });
    try {
      const result = await personalReadingService.setParticipation(enabled);
      this.setData({ participating: Boolean(result.enabled) });
      await this.fetchBoard(1);
    } catch (error) {
      this.setData({
        participating: previous,
        error: mapPersonalReadingError(error),
      });
      wx.showToast({ title: '参与状态更新失败', icon: 'none' });
    } finally {
      this.setData({ participateBusy: false });
    }
  },

  switchMetricTab(event: WechatMiniprogram.TouchEvent) {
    const key = event.currentTarget.dataset.key as GlobalMetricTab;
    if (!key || key === this.data.metricTab) return;
    let periodType = this.data.periodType;
    const metric = metricForGlobalTab(key, periodType);
    if (metric === 'WEEKLY_CHECKIN') periodType = 'WEEK';
    if (metric === 'MONTHLY_CHECKIN') periodType = 'MONTH';
    this.setData({ metricTab: key, rows: [], myRank: 0, myRankLabel: '—' });
    this.applyLatestPeriod(periodType);
    void this.fetchBoard(1);
  },

  switchPeriodType(event: WechatMiniprogram.TouchEvent) {
    const type = event.currentTarget.dataset.type as LeaderboardPeriodType;
    if (type !== 'WEEK' && type !== 'MONTH') return;
    if (type === this.data.periodType) return;
    this.setData({ rows: [], myRank: 0, myRankLabel: '—' });
    this.applyLatestPeriod(type);
    void this.fetchBoard(1);
  },

  prevPage() {
    if (this.data.page <= 1 || this.data.listLoading) return;
    void this.fetchBoard(this.data.page - 1);
  },

  nextPage() {
    if (!this.data.hasMore || this.data.listLoading) return;
    void this.fetchBoard(this.data.page + 1);
  },

  mapRows(items: GlobalLeaderboardEntry[], metric: GlobalLeaderboardMetric, me: string): RowView[] {
    return (items || []).map((item) => {
      const displayName = (item.nickname || '').trim() || '未命名用户';
      return {
        ...item,
        displayName,
        valueLabel: formatGlobalValue(metric, item.value),
        isMe: item.userId === me,
        rankLabel: String(item.rank),
        rankTierClass: rankTierClassOf(item.rank),
        rankMedalSrc: rankMedalSrcOf(item.rank),
        flashing: false,
      };
    });
  },

  resolveMyRank(rows: RowView[], participating: boolean): { myRank: number; myRankLabel: string } {
    const mine = rows.find((row) => row.isMe);
    if (mine) {
      return { myRank: mine.rank, myRankLabel: String(mine.rank) };
    }
    if (!participating) {
      return { myRank: 0, myRankLabel: '—' };
    }
    return { myRank: this.data.myRank, myRankLabel: this.data.myRank > 0 ? String(this.data.myRank) : '—' };
  },

  async fetchBoard(page: number) {
    const seq = ++this.fetchSeq;
    const metric = this.data.metric;
    const period = this.data.period;
    const periodType = this.data.periodType;
    this.setData({ listLoading: true, error: page === 1 ? '' : this.data.error });
    try {
      const result = await personalReadingService.listGlobal({
        metric,
        period,
        page,
        pageSize: PAGE_SIZE,
      });
      if (seq !== this.fetchSeq) return;
      if (result.scope !== 'GLOBAL') {
        throw new Error('响应作用域不是 GLOBAL');
      }
      const me = authStore.getState().user?.id || '';
      const rows = this.mapRows(result.items || [], metric, me);
      const pageSize = result.pageSize || PAGE_SIZE;
      const currentPage = result.page || page;
      const myRankState = this.resolveMyRank(rows, this.data.participating);
      this.setData({
        rows,
        page: currentPage,
        hasMore: currentPage * pageSize < (result.total || 0),
        metricVersion: result.metricVersion || 0,
        periodLabel: formatPeriodLabel(periodType, period),
        emptyText: personalReadingCopy.emptyBoard,
        error: '',
        ...myRankState,
      });
      if (
        this.data.participating &&
        me &&
        !rows.some((row) => row.isMe) &&
        myRankState.myRank <= 0
      ) {
        void this.refreshMyRankAway(me, seq, currentPage === 1 ? 2 : 1);
      }
    } catch (error) {
      if (seq !== this.fetchSeq) return;
      this.setData({ error: mapPersonalReadingError(error) });
    } finally {
      if (seq === this.fetchSeq) this.setData({ listLoading: false });
    }
  },

  async refreshMyRankAway(userId: string, seq: number, startPage = 1) {
    try {
      const found = await this.findMyPage(userId, startPage);
      if (seq !== this.fetchSeq) return;
      if (!found) {
        this.setData({ myRank: 0, myRankLabel: '—' });
        return;
      }
      this.setData({ myRank: found.rank, myRankLabel: String(found.rank) });
    } catch {
      // ignore background rank lookup failures
    }
  },

  async locateMe() {
    if (this.data.locateBusy || this.data.listLoading) return;
    if (!this.data.participating) {
      wx.showToast({ title: '请先开启参与全站榜', icon: 'none' });
      return;
    }
    const me = authStore.getState().user?.id || '';
    if (!me) {
      wx.showToast({ title: personalReadingCopy.unauthorized, icon: 'none' });
      return;
    }

    const onPage = this.data.rows.find((row) => row.isMe);
    if (onPage) {
      this.flashMeRow(me);
      return;
    }

    this.setData({ locateBusy: true });
    try {
      const found = await this.findMyPage(me);
      if (!found) {
        wx.showToast({ title: '当前榜单未找到你', icon: 'none' });
        return;
      }
      await this.fetchBoard(found.page);
      this.setData({
        myRank: found.rank,
        myRankLabel: String(found.rank),
      });
      setTimeout(() => this.flashMeRow(me), 80);
    } catch (error) {
      this.setData({ error: mapPersonalReadingError(error) });
    } finally {
      this.setData({ locateBusy: false });
    }
  },

  async findMyPage(
    userId: string,
    startPage = 1,
  ): Promise<{ page: number; rank: number } | null> {
    const metric = this.data.metric;
    const period = this.data.period;
    let page = Math.max(1, startPage);
    let hasMore = true;
    while (hasMore) {
      const result = await personalReadingService.listGlobal({
        metric,
        period,
        page,
        pageSize: PAGE_SIZE,
      });
      const hit = (result.items || []).find((item) => item.userId === userId);
      if (hit) return { page: result.page || page, rank: hit.rank };
      const pageSize = result.pageSize || PAGE_SIZE;
      const currentPage = result.page || page;
      hasMore = currentPage * pageSize < (result.total || 0);
      page = currentPage + 1;
      if (page > 50) break;
    }
    return null;
  },

  flashMeRow(userId: string) {
    const query = this.createSelectorQuery();
    query.select(`#rank-row-${userId}`).boundingClientRect();
    query.selectViewport().scrollOffset();
    query.exec((res) => {
      const rect = res?.[0] as WechatMiniprogram.BoundingClientRectCallbackResult | undefined;
      const viewport = res?.[1] as WechatMiniprogram.ScrollOffsetCallbackResult | undefined;
      if (rect && viewport) {
        const top = Math.max(0, viewport.scrollTop + rect.top - 120);
        wx.pageScrollTo({ scrollTop: top, duration: 280 });
      }
      this.runFlash(userId, 3);
    });
  },

  runFlash(userId: string, timesLeft: number) {
    if (this.flashTimer) clearTimeout(this.flashTimer);
    if (timesLeft <= 0) {
      this.setData({
        rows: this.data.rows.map((row) =>
          row.userId === userId ? { ...row, flashing: false } : row,
        ),
      });
      return;
    }
    this.setData({
      rows: this.data.rows.map((row) =>
        row.userId === userId ? { ...row, flashing: true } : row,
      ),
    });
    this.flashTimer = setTimeout(() => {
      this.setData({
        rows: this.data.rows.map((row) =>
          row.userId === userId ? { ...row, flashing: false } : row,
        ),
      });
      this.flashTimer = setTimeout(() => this.runFlash(userId, timesLeft - 1), 160);
    }, 280);
  },
});
