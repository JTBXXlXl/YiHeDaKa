import {
  beginPageRequest,
  invalidatePageRequests,
  pausePageRequests,
  resumePageRequests,
  disposePageRequests,
  pageRequestsActive,
} from '../../utils/page-requests';
import { activityService, type Activity } from '../../services/activities';
import {
  canViewCompletionStats,
  completionStatisticsService,
  completionStatsCopy,
  defaultSummaryRange,
  formatStatsCount,
  formatStatsRate,
  mapCompletionStatsError,
  type CompletionStatsBucket,
  type CompletionStatsPeriod,
  type CompletionStatsScope,
} from '../../services/completion-statistics';
import { groupService, type Group, type GroupMember } from '../../services/groups';
import {
  groupMemberCategoryService,
  type MemberCategory,
} from '../../services/group-member-categories';
import { planService, type Plan } from '../../services/plans';

interface Option {
  id: string;
  title: string;
}

interface BucketView extends CompletionStatsBucket {
  rangeLabel: string;
  rateLabel: string;
  requiredLabel: string;
  completedLabel: string;
  validLabel: string;
  eligibleLabel: string;
}

interface TotalsView {
  memberCount: string;
  requiredLabel: string;
  completedLabel: string;
  rateLabel: string;
  validLabel: string;
  eligibleLabel: string;
}

Page({
  onHide() {
    pausePageRequests(this);
  },
  onUnload() {
    disposePageRequests(this);
  },
  data: {
    groupId: '',
    loading: true,
    querying: false,
    error: '',
    group: {} as Group,
    canView: false,
    title: completionStatsCopy.title,
    subtitle: completionStatsCopy.subtitle,
    scopeType: 'GROUP' as CompletionStatsScope,
    periodType: 'WEEK' as CompletionStatsPeriod,
    from: '',
    to: '',
    scopeId: '',
    memberId: '',
    categoryId: '',
    scopeTabs: [
      { key: 'GROUP', label: '圈子' },
      { key: 'PLAN', label: '计划' },
      { key: 'TASK', label: '活动' },
    ],
    periodTabs: [
      { key: 'DAY', label: '按日' },
      { key: 'WEEK', label: '按周' },
      { key: 'MONTH', label: '按月' },
      { key: 'CUSTOM', label: '整段' },
    ],
    plans: [] as Option[],
    tasks: [] as Option[],
    members: [] as Option[],
    categories: [] as Option[],
    scopeOptions: [] as Option[],
    scopeIndex: 0,
    memberOptions: [] as Option[],
    memberIndex: 0,
    categoryOptions: [] as Option[],
    categoryIndex: 0,
    showScopePicker: false,
    completionConfigured: true,
    ruleHint: '',
    totals: null as TotalsView | null,
    rows: [] as BucketView[],
    page: 1,
    hasMore: false,
    emptyText: completionStatsCopy.empty,
  },

  onLoad(options: { groupId?: string; id?: string }) {
    resumePageRequests(this);
    if (!pageRequestsActive(this)) return;
    const range = defaultSummaryRange();
    this.setData({
      groupId: options.groupId || options.id || '',
      from: range.from,
      to: range.to,
    });
  },

  onShow() {
    resumePageRequests(this);
    if (!pageRequestsActive(this)) return;
    this.setData({
      loading: false,
      loadingMore: false,
      querying: false,
      feedLoading: false,
      interactionLoading: false,
    });
    if (this.data.groupId) void this.load();
  },

  onPullDownRefresh() {
    void this.query(1).finally(() => wx.stopPullDownRefresh());
  },

  async load() {
    if (!pageRequestsActive(this)) return;
    invalidatePageRequests(this, ['stats-query', 'stats-filters']);
    this.setData({ querying: false });
    if (!this.data.groupId) {
      this.setData({ loading: false, error: '缺少圈子 ID' });
      return;
    }
    const ticket = beginPageRequest(this, 'stats-load', () => this.data.groupId);
    this.setData({ loading: true, error: '' });
    try {
      const group = await groupService.get(this.data.groupId);
      if (!ticket.current()) return;
      const canView = canViewCompletionStats(group);
      this.setData({ group, canView });
      if (!canView) {
        this.setData({
          rows: [],
          totals: null,
          hasMore: false,
          error:
            group.status === 'DISSOLVED'
              ? completionStatsCopy.dissolved
              : completionStatsCopy.forbidden,
        });
        return;
      }
      await this.loadFilters();
      if (!ticket.current()) return;
      await this.query(1);
      if (!ticket.current()) return;
    } catch (error) {
      if (!ticket.current()) return;
      this.setData({
        error: mapCompletionStatsError(error, {
          dissolved: this.data.group?.status === 'DISSOLVED',
        }),
      });
    } finally {
      if (!ticket.current()) return;
      this.setData({ loading: false });
    }
  },

  async loadFilters() {
    if (!pageRequestsActive(this)) return;
    const ticket = beginPageRequest(this, 'stats-filters', () => this.data.groupId);
    const [plansRes, tasksRes, membersRes, categories] = await Promise.all([
      planService.list(this.data.groupId, 1, 50).catch(() => ({ items: [] as Plan[] })),
      activityService
        .list(1, undefined, 50, undefined, this.data.groupId)
        .catch(() => ({ items: [] as Activity[] })),
      groupService.members(this.data.groupId, 1, { pageSize: 50 }).catch(() => ({
        items: [] as GroupMember[],
      })),
      groupMemberCategoryService.list(this.data.groupId).catch(() => [] as MemberCategory[]),
    ]);
    if (!ticket.current()) return;
    const plans = (plansRes.items || [])
      .filter((item) => item.status === 'PUBLISHED' || item.status === 'ENDED')
      .map((item) => ({ id: item.id, title: item.name || item.id }));
    const tasks = (tasksRes.items || [])
      .filter(
        (item) => item.type === 'CHECKIN' && item.status !== 'DRAFT' && item.status !== 'ARCHIVED',
      )
      .map((item) => ({ id: item.id, title: item.title || item.id }));
    const members: Option[] = [
      { id: '', title: '全部成员' },
      ...(membersRes.items || []).map((item) => ({
        id: item.userId,
        title: item.nickname || item.userId,
      })),
    ];
    const cats: Option[] = [
      { id: '', title: '全部分组' },
      ...categories.map((item) => ({ id: item.id, title: item.name })),
    ];
    const memberIndex = Math.max(
      0,
      members.findIndex((item) => item.id === this.data.memberId),
    );
    const categoryIndex = Math.max(
      0,
      cats.findIndex((item) => item.id === this.data.categoryId),
    );
    this.setData({
      plans,
      tasks,
      members,
      categories: cats,
      memberOptions: members,
      categoryOptions: cats,
      memberIndex,
      memberId: members[memberIndex].id,
      categoryIndex,
      categoryId: cats[categoryIndex].id,
    });
    this.applyScope(this.data.scopeType, this.data.scopeId, plans, tasks);
  },

  applyScope(
    scopeType: CompletionStatsScope,
    preferredId: string,
    plans?: Option[],
    tasks?: Option[],
  ) {
    const planOptions = plans || this.data.plans;
    const taskOptions = tasks || this.data.tasks;
    if (scopeType === 'GROUP') {
      this.setData({
        scopeType,
        scopeId: '',
        scopeOptions: [],
        scopeIndex: 0,
        showScopePicker: false,
      });
      return;
    }
    const options = scopeType === 'PLAN' ? planOptions : taskOptions;
    let index = Math.max(0, options.findIndex((item) => item.id === preferredId));
    if (!preferredId) index = 0;
    this.setData({
      scopeType,
      scopeOptions: options,
      scopeIndex: index,
      scopeId: options[index]?.id || '',
      showScopePicker: true,
    });
  },

  switchScope(event: WechatMiniprogram.TouchEvent) {
    const key = event.currentTarget.dataset.key as CompletionStatsScope;
    if (key !== 'GROUP' && key !== 'PLAN' && key !== 'TASK') return;
    if (key === this.data.scopeType) return;
    this.applyScope(key, '');
    void this.query(1);
  },

  switchPeriod(event: WechatMiniprogram.TouchEvent) {
    const key = event.currentTarget.dataset.key as CompletionStatsPeriod;
    if (key !== 'DAY' && key !== 'WEEK' && key !== 'MONTH' && key !== 'CUSTOM') return;
    if (key === this.data.periodType) return;
    this.setData({ periodType: key });
    void this.query(1);
  },

  onScopePick(event: WechatMiniprogram.PickerChange) {
    const index = Number(event.detail.value || 0);
    const selected = this.data.scopeOptions[index];
    this.setData({ scopeIndex: index, scopeId: selected?.id || '' });
    void this.query(1);
  },

  onMemberPick(event: WechatMiniprogram.PickerChange) {
    const index = Number(event.detail.value || 0);
    const selected = this.data.memberOptions[index];
    this.setData({ memberIndex: index, memberId: selected?.id || '' });
    void this.query(1);
  },

  onCategoryPick(event: WechatMiniprogram.PickerChange) {
    const index = Number(event.detail.value || 0);
    const selected = this.data.categoryOptions[index];
    this.setData({ categoryIndex: index, categoryId: selected?.id || '' });
    void this.query(1);
  },

  onFrom(event: WechatMiniprogram.PickerChange) {
    this.invalidateQuery();
    this.setData({ from: String(event.detail.value || '') });
  },

  onTo(event: WechatMiniprogram.PickerChange) {
    this.invalidateQuery();
    this.setData({ to: String(event.detail.value || '') });
  },

  applyRange() {
    void this.query(1);
  },

  invalidateQuery() {
    invalidatePageRequests(this, ['stats-query']);
    this.setData({ querying: false, rows: [], totals: null, hasMore: false });
  },

  toBucketView(item: CompletionStatsBucket): BucketView {
    return {
      ...item,
      rangeLabel: item.from === item.to ? item.from : `${item.from} ~ ${item.to}`,
      rateLabel: formatStatsRate(item.completionRate),
      requiredLabel: formatStatsCount(item.requiredMemberDays),
      completedLabel: formatStatsCount(item.completedMemberDays),
      validLabel: formatStatsCount(item.validSubmissionCount),
      eligibleLabel: formatStatsCount(item.eligibleSubmissionCount),
    };
  },

  async query(page: number) {
    if (!pageRequestsActive(this)) return;
    if (!this.data.canView || (page > 1 && this.data.querying)) return;
    const ticket = beginPageRequest(this, 'stats-query', () => [
      this.data.groupId,
      this.data.scopeType,
      this.data.scopeId,
      this.data.periodType,
      this.data.from,
      this.data.to,
      this.data.memberId,
      this.data.categoryId,
      this.data.canView,
    ]);
    if (page === 1) this.setData({ rows: [], totals: null, hasMore: false });
    this.setData({ querying: true, error: page === 1 ? '' : this.data.error });
    try {
      const result = await completionStatisticsService.query(this.data.groupId, {
        scopeType: this.data.scopeType,
        scopeId: this.data.scopeType === 'GROUP' ? undefined : this.data.scopeId,
        periodType: this.data.periodType,
        from: this.data.from,
        to: this.data.to,
        memberId: this.data.memberId || undefined,
        categoryId: this.data.categoryId || undefined,
        page,
        pageSize: 50,
      });
      if (!ticket.current()) return;
      const rows = (result.items || []).map((item) => this.toBucketView(item));
      this.setData({
        rows: page === 1 ? rows : [...this.data.rows, ...rows],
        page: result.page,
        hasMore: result.page * result.pageSize < result.total,
        completionConfigured: result.completionConfigured,
        ruleHint: result.completionConfigured ? '' : completionStatsCopy.ruleOff,
        totals: {
          memberCount: formatStatsCount(result.totals?.memberCount ?? result.memberCount),
          requiredLabel: formatStatsCount(result.totals?.requiredMemberDays),
          completedLabel: formatStatsCount(result.totals?.completedMemberDays),
          rateLabel: formatStatsRate(result.totals?.completionRate),
          validLabel: formatStatsCount(result.totals?.validSubmissionCount),
          eligibleLabel: formatStatsCount(result.totals?.eligibleSubmissionCount),
        },
        emptyText: completionStatsCopy.empty,
      });
    } catch (error) {
      if (!ticket.current()) return;
      this.setData({
        error: mapCompletionStatsError(error, {
          dissolved: this.data.group?.status === 'DISSOLVED',
        }),
        rows: page === 1 ? [] : this.data.rows,
        totals: page === 1 ? null : this.data.totals,
      });
    } finally {
      if (!ticket.current()) return;
      this.setData({ querying: false });
    }
  },

  more() {
    if (!this.data.hasMore || this.data.querying) return;
    void this.query(this.data.page + 1);
  },

});
