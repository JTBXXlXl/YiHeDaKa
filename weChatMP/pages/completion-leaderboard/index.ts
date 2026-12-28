import { readTour, finishTour, TOUR_PRACTICE_URL } from '../../utils/onboarding';
import { groupService, type Group } from '../../services/groups';
import {
  canViewGroupLeaderboard,
  completionLeaderboardCopy,
  completionLeaderboardService,
  findMyEntry,
  formatCompletionLeaderboardValue,
  mapCompletionLeaderboardError,
  type CompletionLeaderboardEntry,
} from '../../services/completion-leaderboard';
import { rankMedalSrcOf, rankTierClassOf } from '../../services/leaderboard';
import { resolveUserAvatarSrc } from '../../services/profile-media';
import { authStore } from '../../stores/auth';

const PAGE_SIZE = 10;
/** 与 .rank-row min-height 对齐，按单页条数占位 */
const ROW_HEIGHT_RPX = 144;
const METRIC = 'VALID_SUBMISSION_COUNT' as const;
const PERIOD_TYPE = 'ALL' as const;
const SCOPE_TYPE = 'GROUP' as const;

interface RowView extends CompletionLeaderboardEntry {
  rankKey: string;
  displayName: string;
  nameInitial: string;
  valueLabel: string;
  valueNumber: string;
  isMe: boolean;
  rankLabel: string;
  rankTierClass: string;
  rankMedalSrc: string;
}

interface MyRankView {
  visible: boolean;
  rankLabel: string;
  valueLabel: string;
  hint: string;
}

function nameInitial(name: string): string {
  const text = (name || '').trim();
  return text ? text.slice(0, 1) : '读';
}

Page({
  fetchSeq: 0,
  rowCache: [] as RowView[],
  nextPage: 1,
  totalCached: 0,
  locateSeq: 0,
  data: {
    isAuthenticated: false,
    showPractice: false,
    practiceUrl: TOUR_PRACTICE_URL,
    groupId: '',
    loading: true,
    error: '',
    group: {} as Group,
    canView: false,
    heroSub: completionLeaderboardCopy.subtitle as string,
    rows: [] as RowView[],
    page: 1,
    hasMore: false,
    listLoading: false,
    loadingMore: false,
    locating: false,
    listMinHeight: PAGE_SIZE * ROW_HEIGHT_RPX,
    emptyText: completionLeaderboardCopy.empty,
    myRank: { visible: false, rankLabel: '', valueLabel: '', hint: '' } as MyRankView,
  },

  onLoad(options: { groupId?: string; id?: string; tour?: string }) {
    this.setData({ showPractice: options.tour === '1', groupId: options.groupId || options.id || '' });
  },

  skipPractice() {
    finishTour('DISMISSED');
    this.setData({ showPractice: false });
  },

  onShow() {
    if (this.data.showPractice && readTour()?.status !== 'ACTIVE') this.setData({ showPractice: false });
    this.setData({ isAuthenticated: authStore.getState().isAuthenticated });
    if (!this.data.groupId) return;
    void this.load();
  },

  onReachBottom() {
    if (this.data.locating) return;
    if (!this.data.canView || this.data.loading || this.data.loadingMore || this.data.listLoading) return;
    if (!this.data.hasMore) return;
    void this.fetchBoard(false);
  },

  onHide() {
    this.locateSeq += 1;
    this.setData({ locating: false });
  },

  async locateMyRank() {
    if (this.data.locating) return;
    if (!authStore.getState().isAuthenticated) {
      wx.showToast({ title: '登录后可查看我的位置', icon: 'none' });
      return;
    }
    if (this.data.listLoading || this.data.loadingMore) {
      wx.showToast({ title: '榜单加载中，请稍后重试', icon: 'none' });
      return;
    }
    const seq = ++this.locateSeq;
    this.setData({ locating: true });
    try {
      while (!this.data.rows.some((row) => row.isMe) && this.data.hasMore) {
        const page = this.nextPage;
        await this.fetchBoard(false);
        if (seq !== this.locateSeq) return;
        if (this.data.error || this.nextPage <= page) {
          wx.showToast({ title: '定位失败，请稍后重试', icon: 'none' });
          return;
        }
      }
      if (seq !== this.locateSeq) return;
      if (!this.data.rows.some((row) => row.isMe)) {
        wx.showToast({ title: '你还未进入当前榜单', icon: 'none' });
        return;
      }
      wx.nextTick(() => {
        if (seq !== this.locateSeq) return;
        wx.pageScrollTo({ selector: '#my-rank-row', offsetTop: -24, duration: 300 });
      });
    } finally {
      if (seq === this.locateSeq) this.setData({ locating: false });
    }
  },

  async load() {
    if (!this.data.groupId) {
      this.setData({ loading: false, error: '缺少圈子 ID' });
      return;
    }
    this.setData({ loading: true, error: '' });
    try {
      const isGuest = !authStore.getState().isAuthenticated;
      const group = await (isGuest ? groupService.discoverDetail(this.data.groupId) : groupService.get(this.data.groupId));
      const canView = canViewGroupLeaderboard(group) ||
        (group.visibility === 'DISCOVERABLE' && group.status !== 'DISSOLVED');
      this.setData({
        group,
        canView,
        heroSub: '',
      });
      if (!canView) {
        this.rowCache = [];
        this.nextPage = 1;
        this.totalCached = 0;
        this.setData({
          error:
            group.status === 'DISSOLVED'
              ? completionLeaderboardCopy.dissolved
              : completionLeaderboardCopy.forbidden,
          rows: [],
          hasMore: false,
        });
        return;
      }
      this.rowCache = [];
      this.nextPage = 1;
      this.totalCached = 0;
      await this.fetchBoard(true);
    } catch (error) {
      this.setData({
        error: mapCompletionLeaderboardError(error, {
          groupDissolved: this.data.group?.status === 'DISSOLVED',
          metric: METRIC,
          scopeType: SCOPE_TYPE,
        }),
      });
    } finally {
      this.setData({ loading: false });
    }
  },

  async fetchBoard(reset: boolean) {
    if (!this.data.canView) return;
    if (!reset && (this.data.loadingMore || this.data.listLoading || !this.data.hasMore)) return;

    const page = reset ? 1 : this.nextPage;
    const needed = page * PAGE_SIZE;
    if (!reset && this.rowCache.length >= needed) {
      this.nextPage = page + 1;
      this.setData({
        rows: this.rowCache.slice(0, needed),
        page,
        hasMore: needed < this.totalCached,
      });
      return;
    }

    const seq = ++this.fetchSeq;
    this.setData({
      listLoading: reset && this.rowCache.length === 0,
      loadingMore: !reset,
      error: reset ? '' : this.data.error,
    });
    try {
      const guest = !authStore.getState().isAuthenticated || !this.data.group.myRole;
      const result = await (guest ? completionLeaderboardService.publicList : completionLeaderboardService.list)(
        this.data.groupId,
        {
          scopeType: SCOPE_TYPE,
          scopeId: this.data.groupId,
          metric: METRIC,
          periodType: PERIOD_TYPE,
          page,
          pageSize: PAGE_SIZE,
        },
      );
      if (seq !== this.fetchSeq) return;

      const selfId = authStore.getState().user?.id;
      const rows: RowView[] = await Promise.all(
        (result.items || []).map(async (item, index) => {
          const displayName = item.nickname || (guest ? `第 ${item.rank} 名` : item.userId || `第 ${item.rank} 名`);
          const valueLabel = formatCompletionLeaderboardValue(METRIC, item.value);
          const avatarUrl = (item.avatarUrl || '').trim()
            ? await resolveUserAvatarSrc(item.avatarUrl)
            : '';
          return {
            ...item,
            rankKey: `${item.userId || item.rank}-${page}-${index}`,
            avatarUrl: avatarUrl || null,
            displayName,
            nameInitial: nameInitial(displayName),
            valueLabel,
            valueNumber: String(Math.max(0, Math.floor(Number(item.value) || 0))),
            isMe: !guest && !!selfId && item.userId === selfId,
            rankLabel: String(item.rank),
            rankTierClass: rankTierClassOf(item.rank),
            rankMedalSrc: rankMedalSrcOf(item.rank),
          };
        }),
      );
      if (seq !== this.fetchSeq) return;

      if (reset) {
        this.rowCache = rows;
      } else {
        const seen = new Set(this.rowCache.map((item) => item.userId || item.rankKey));
        for (const row of rows) {
          const key = row.userId || row.rankKey;
          if (!seen.has(key)) {
            seen.add(key);
            this.rowCache.push(row);
          }
        }
      }
      this.totalCached = Number(result.total) || this.rowCache.length;
      this.nextPage = page + 1;

      const patch: Record<string, unknown> = {
        rows: this.rowCache.slice(),
        page,
        hasMore: this.rowCache.length < this.totalCached,
        emptyText: completionLeaderboardCopy.empty,
        error: '',
      };

      if (reset) {
        const mine = guest ? null : findMyEntry(result.items, selfId);
        patch.myRank = mine
          ? {
              visible: !guest,
              rankLabel: `第 ${mine.rank} 名`,
              valueLabel: formatCompletionLeaderboardValue(METRIC, mine.value),
              hint: mine.tied ? '与他人并列' : '',
            }
          : {
              visible: !guest,
              rankLabel: '',
              valueLabel: '',
              hint: completionLeaderboardCopy.myMissing,
            };
      }

      this.setData(patch);
    } catch (error) {
      if (seq !== this.fetchSeq) return;
      this.setData({
        rows: reset ? [] : this.data.rows,
        error: mapCompletionLeaderboardError(error, {
          groupDissolved: this.data.group?.status === 'DISSOLVED',
          metric: METRIC,
          scopeType: SCOPE_TYPE,
        }),
        myRank: reset
          ? { visible: false, rankLabel: '', valueLabel: '', hint: '' }
          : this.data.myRank,
      });
    } finally {
      if (seq === this.fetchSeq) this.setData({ listLoading: false, loadingMore: false });
    }
  },
});
