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

const PAGE_SIZE = 20;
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
  data: {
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
    emptyText: completionLeaderboardCopy.empty,
    myRank: { visible: false, rankLabel: '', valueLabel: '', hint: '' } as MyRankView,
  },

  onLoad(options: { groupId?: string; id?: string }) {
    this.setData({ groupId: options.groupId || options.id || '' });
  },

  onShow() {
    if (!this.data.groupId) return;
    void this.load();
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
      const canView = isGuest ? group.visibility === 'DISCOVERABLE' : canViewGroupLeaderboard(group);
      this.setData({
        group,
        canView,
        heroSub: '',
      });
      if (!canView) {
        this.setData({
          error:
            group.status === 'DISSOLVED'
              ? completionLeaderboardCopy.dissolved
              : completionLeaderboardCopy.forbidden,
          rows: [],
        });
        return;
      }
      await this.fetchBoard(1);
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

  prevPage() {
    if (this.data.page <= 1 || this.data.listLoading) return;
    void this.fetchBoard(this.data.page - 1);
  },

  nextPage() {
    if (!this.data.hasMore || this.data.listLoading) return;
    void this.fetchBoard(this.data.page + 1);
  },

  async fetchBoard(page: number) {
    if (!this.data.canView) return;
    const seq = ++this.fetchSeq;
    this.setData({ listLoading: true, error: page === 1 ? '' : this.data.error });
    try {
      const guest = !authStore.getState().isAuthenticated;
      const result = await (guest ? completionLeaderboardService.publicList : completionLeaderboardService.list)(this.data.groupId, {
        scopeType: SCOPE_TYPE,
        scopeId: this.data.groupId,
        metric: METRIC,
        periodType: PERIOD_TYPE,
        page,
        pageSize: PAGE_SIZE,
      });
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
            rankKey: `${page}-${index}`,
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
      const mine = guest ? null : findMyEntry(result.items, selfId);
      const myRank: MyRankView = mine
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

      this.setData({
        rows,
        page: result.page,
        hasMore: result.page * result.pageSize < result.total,
        emptyText: completionLeaderboardCopy.empty,
        error: '',
        myRank,
      });
    } catch (error) {
      if (seq !== this.fetchSeq) return;
      this.setData({
        rows: page === 1 ? [] : this.data.rows,
        error: mapCompletionLeaderboardError(error, {
          groupDissolved: this.data.group?.status === 'DISSOLVED',
          metric: METRIC,
          scopeType: SCOPE_TYPE,
        }),
        myRank: { visible: false, rankLabel: '', valueLabel: '', hint: '' },
      });
    } finally {
      if (seq === this.fetchSeq) this.setData({ listLoading: false });
    }
  },
});
