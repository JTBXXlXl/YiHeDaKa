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
import { ROUTES } from '../../constants/routes';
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
      { key: 'TASK', label: '任务' },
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
    const range = defaultSummaryRange();
    this.setData({
      groupId: options.groupId || options.id || '',
      from: range.from,
      to: range.to,
    });
  },

  onShow() {
    if (this.data.groupId) void this.load();
  },

  onPullDownRefresh() {
    void this.query(1).finally(() => wx.stopPullDownRefresh());
  },

  async load() {
    if (!this.data.groupId) {
      this.setData({ loading: false, error: '缺少圈子 ID' });
      return;
    }
    this.setData({ loading: true, error: '' });
    try {
      const group = await groupService.get(this.data.groupId);
      const canView = canViewCompletionStats(group);
      this.setData({ group, canView });
      if (!canView) {
        this.setData({
          error:
            group.status === 'DISSOLVED'
              ? completionStatsCopy.dissolved
              : completionStatsCopy.forbidden,
        });
        return;
      }
      await this.loadFilters();
      await this.query(1);
    } catch (error) {
      this.setData({
        error: mapCompletionStatsError(error, { dissolved: this.data.group?.status === 'DISSOLVED' }),
      });
    } finally {
      this.setData({ loading: false });
    }
  },

  async loadFilters() {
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
    const plans = (plansRes.items || [])
      .filter((item) => item.status === 'PUBLISHED' || item.status === 'ENDED')
      .map((item) => ({ id: item.id, title: item.name || item.id }));
    const tasks = (tasksRes.items || [])
      .filter((item) => item.type === 'CHECKIN' && item.status !== 'DRAFT' && item.status !== 'ARCHIVED')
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
    this.setData({
      plans,
      tasks,
      members,
      categories: cats,
      memberOptions: members,
      categoryOptions: cats,
      memberIndex: 0,
      categoryIndex: 0,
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
    this.setData({ from: String(event.detail.value || '') });
  },

  onTo(event: WechatMiniprogram.PickerChange) {
    this.setData({ to: String(event.detail.value || '') });
  },

  applyRange() {
    void this.query(1);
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
    if (!this.data.canView || this.data.querying) return;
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
      this.setData({
        error: mapCompletionStatsError(error, {
          dissolved: this.data.group?.status === 'DISSOLVED',
        }),
        rows: page === 1 ? [] : this.data.rows,
        totals: page === 1 ? null : this.data.totals,
      });
    } finally {
      this.setData({ querying: false });
    }
  },

  more() {
    if (!this.data.hasMore || this.data.querying) return;
    void this.query(this.data.page + 1);
  },

  openExport() {
    if (!this.data.canView) return;
    const parts = [
      `groupId=${encodeURIComponent(this.data.groupId)}`,
      `exportType=GROUP_COMPLETION`,
      `scopeType=${encodeURIComponent(this.data.scopeType)}`,
      `periodType=${encodeURIComponent(this.data.periodType)}`,
      `from=${encodeURIComponent(this.data.from)}`,
      `to=${encodeURIComponent(this.data.to)}`,
    ];
    if (this.data.scopeType !== 'GROUP' && this.data.scopeId) {
      parts.push(`scopeId=${encodeURIComponent(this.data.scopeId)}`);
    }
    if (this.data.memberId) parts.push(`memberId=${encodeURIComponent(this.data.memberId)}`);
    if (this.data.categoryId) parts.push(`categoryId=${encodeURIComponent(this.data.categoryId)}`);
    wx.navigateTo({ url: `${ROUTES.export}?${parts.join('&')}` });
  },
});
