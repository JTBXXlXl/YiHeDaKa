import {
  beginPageRequest,
  invalidatePageRequests,
  pausePageRequests,
  resumePageRequests,
  disposePageRequests,
  pageRequestsActive,
} from '../../utils/page-requests';
import { ROUTES } from '../../constants/routes';
import {
  copyTextToClipboard,
  defaultPresetFields,
  defaultSummaryRange,
  formatCompletionRate,
  formatSummaryTime,
  mapSummaryError,
  summaryService,
  summarizeOverviewMetrics,
  validateSummaryRange,
  type SummaryActivityRow,
  type SummaryDateRow,
  type SummaryMemberRow,
  type SummaryPreset,
  type SummaryScope,
  type SummarySort,
} from '../../services/summary';

type TabKey = 'overview' | 'members' | 'dates' | 'activities' | 'text' | 'presets';

interface MemberView extends SummaryMemberRow {
  rateLabel: string;
  firstLabel: string;
  lastLabel: string;
}

interface DateView extends SummaryDateRow {
  rateLabel: string;
}

interface ActivityView extends SummaryActivityRow {
  rateLabel: string;
}

const MEMBER_SORTS: SummarySort[] = [
  'COMPLETED_DESC',
  'COMPLETED_ASC',
  'SUBMISSIONS_DESC',
  'NAME_ASC',
];

Page({
  onHide() {
    pausePageRequests(this);
  },
  onUnload() {
    disposePageRequests(this);
  },
  onShow() {
    const hidden = !pageRequestsActive(this);
    resumePageRequests(this);
    if (!pageRequestsActive(this)) return;
    if (hidden) {
      this.setData({ loading: false, loadingMore: false, busy: false });
      void this.reload();
    }
  },
  data: {
    scopeType: 'ACTIVITY' as SummaryScope,
    scopeId: '',
    loading: true,
    loadingMore: false,
    busy: false,
    error: '',
    tab: 'overview' as TabKey,
    tabs: [] as Array<{ key: TabKey; label: string }>,
    from: '',
    to: '',
    metrics: [] as Array<{ key: string; label: string; value: string }>,
    incompleteOnly: false,
    includeMaskedPhone: false,
    memberSortIndex: 0,
    memberSortLabels: ['完成天数↓', '完成天数↑', '提交次数↓', '昵称↑'],
    memberItems: [] as MemberView[],
    memberPage: 1,
    memberHasMore: false,
    dateItems: [] as DateView[],
    datePage: 1,
    dateHasMore: false,
    activityItems: [] as ActivityView[],
    activityPage: 1,
    activityHasMore: false,
    textDate: '',
    maxNames: '10',
    textResult: '',
    textMeta: '',
    presetName: '',
    presets: [] as SummaryPreset[],
  },

  onLoad(options: { activityId?: string; groupId?: string }) {
    resumePageRequests(this);
    if (!pageRequestsActive(this)) return;
    const range = defaultSummaryRange();
    if (options.groupId) {
      this.setData({
        scopeType: 'GROUP',
        scopeId: options.groupId,
        tab: 'activities',
        tabs: [
          { key: 'activities', label: '活动' },
          { key: 'presets', label: '预设' },
        ],
        from: range.from,
        to: range.to,
        textDate: range.to,
      });
    } else {
      this.setData({
        scopeType: 'ACTIVITY',
        scopeId: options.activityId || '',
        tab: 'overview',
        tabs: [
          { key: 'overview', label: '概览' },
          { key: 'members', label: '成员' },
          { key: 'dates', label: '日期' },
          { key: 'text', label: '复制' },
          { key: 'presets', label: '预设' },
        ],
        from: range.from,
        to: range.to,
        textDate: range.to,
      });
    }
    if (!this.data.scopeId) {
      this.setData({ loading: false, error: '缺少活动或圈子 ID' });
      return;
    }
    void this.reload();
  },

  onPullDownRefresh() {
    void this.reload().finally(() => wx.stopPullDownRefresh());
  },

  rangeQuery() {
    return {
      from: this.data.from,
      to: this.data.to,
      incompleteOnly: this.data.incompleteOnly || undefined,
      includeMaskedPhone: this.data.includeMaskedPhone || undefined,
      sort: MEMBER_SORTS[this.data.memberSortIndex],
    };
  },

  switchTab(event: WechatMiniprogram.TouchEvent) {
    const key = (event.currentTarget.dataset.key || 'overview') as TabKey;
    if (key === this.data.tab) return;
    this.setData({ tab: key, error: '' });
    void this.reload();
  },

  onFrom(event: WechatMiniprogram.PickerChange) {
    this.invalidateSummary();
    this.setData({ from: String(event.detail.value || '') });
  },

  onTo(event: WechatMiniprogram.PickerChange) {
    this.invalidateSummary();
    this.setData({ to: String(event.detail.value || '') });
  },

  onIncomplete(event: WechatMiniprogram.SwitchChange) {
    this.setData({ incompleteOnly: Boolean(event.detail.value) });
    void this.reload();
  },

  onPhoneToggle(event: WechatMiniprogram.SwitchChange) {
    this.setData({ includeMaskedPhone: Boolean(event.detail.value) });
    void this.reload();
  },

  onMemberSort(event: WechatMiniprogram.PickerChange) {
    this.setData({ memberSortIndex: Number(event.detail.value) || 0 });
    void this.reload();
  },

  onTextDate(event: WechatMiniprogram.PickerChange) {
    invalidatePageRequests(this, ['summary-text']);
    this.setData({ busy: false, textResult: '', textMeta: '' });
    this.setData({ textDate: String(event.detail.value || '') });
  },

  onMaxNames(event: WechatMiniprogram.Input) {
    invalidatePageRequests(this, ['summary-text']);
    this.setData({ busy: false, textResult: '', textMeta: '' });
    this.setData({ maxNames: event.detail.value });
  },

  onPresetName(event: WechatMiniprogram.Input) {
    this.setData({ presetName: event.detail.value });
  },

  async reload() {
    if (!pageRequestsActive(this)) return;
    invalidatePageRequests(this, ['summary-data', 'summary-more', 'summary-text']);
    this.setData({ loadingMore: false, busy: false, textResult: '', textMeta: '' });
    const invalid = validateSummaryRange(this.data.from, this.data.to);
    if (invalid) {
      this.setData({ error: invalid, loading: false });
      return;
    }
    const ticket = beginPageRequest(this, 'summary-reload', () => [
      this.data.scopeType,
      this.data.scopeId,
      this.data.tab,
      this.data.from,
      this.data.to,
      this.data.incompleteOnly,
      this.data.includeMaskedPhone,
      this.data.memberSortIndex,
    ]);
    this.setData({
      loading: true,
      error: '',
      metrics: [],
      memberItems: [],
      dateItems: [],
      activityItems: [],
      memberHasMore: false,
      dateHasMore: false,
      activityHasMore: false,
    });
    try {
      if (this.data.scopeType === 'GROUP') {
        if (this.data.tab === 'presets') await this.loadPresets();
        else await this.loadActivities(true);
        if (!ticket.current()) return;
      } else if (this.data.tab === 'overview') await this.loadOverview();
      else if (this.data.tab === 'members') await this.loadMembers(true);
      else if (this.data.tab === 'dates') await this.loadDates(true);
      else if (this.data.tab === 'text') this.setData({ textResult: '', textMeta: '' });
      else if (this.data.tab === 'presets') await this.loadPresets();
      if (!ticket.current()) return;
    } catch (error) {
      if (!ticket.current()) return;
      const message = mapSummaryError(error);
      if (this.data.includeMaskedPhone && /敏感字段/.test(message)) {
        this.setData({ includeMaskedPhone: false, error: message });
      } else {
        this.setData({ error: message });
      }
    } finally {
      if (!ticket.current()) return;
      this.setData({ loading: false });
    }
  },

  invalidateSummary() {
    invalidatePageRequests(this, [
      'summary-reload',
      'summary-data',
      'summary-more',
      'summary-text',
    ]);
    this.setData({
      loading: false,
      loadingMore: false,
      busy: false,
      metrics: [],
      memberItems: [],
      dateItems: [],
      activityItems: [],
      memberHasMore: false,
      dateHasMore: false,
      activityHasMore: false,
      textResult: '',
      textMeta: '',
    });
  },

  async loadOverview() {
    if (!pageRequestsActive(this)) return;
    const ticket = beginPageRequest(this, 'summary-data', () => [
      this.data.scopeType,
      this.data.scopeId,
      this.data.tab,
      this.data.from,
      this.data.to,
      this.data.incompleteOnly,
      this.data.includeMaskedPhone,
      this.data.memberSortIndex,
    ]);
    const overview = await summaryService.overview(this.data.scopeId, this.rangeQuery());
    if (!ticket.current()) return;
    this.setData({ metrics: summarizeOverviewMetrics(overview) });
  },

  async loadMembers(reset: boolean) {
    if (!pageRequestsActive(this)) return;
    const page = reset ? 1 : this.data.memberPage + 1;
    const ticket = beginPageRequest(this, 'summary-data', () => [
      this.data.scopeType,
      this.data.scopeId,
      this.data.tab,
      this.data.from,
      this.data.to,
      this.data.incompleteOnly,
      this.data.includeMaskedPhone,
      this.data.memberSortIndex,
    ]);
    const result = await summaryService.byMember(this.data.scopeId, {
      ...this.rangeQuery(),
      page,
      pageSize: 20,
    });
    if (!ticket.current()) return;
    const mapped: MemberView[] = result.items.map((item) => ({
      ...item,
      rateLabel: formatCompletionRate(item.completionRate),
      firstLabel: formatSummaryTime(item.firstSubmittedAt),
      lastLabel: formatSummaryTime(item.lastSubmittedAt),
    }));
    const memberItems = reset ? mapped : this.data.memberItems.concat(mapped);
    this.setData({
      memberItems,
      memberPage: result.page,
      memberHasMore: result.page * result.pageSize < result.total,
    });
  },

  async loadDates(reset: boolean) {
    if (!pageRequestsActive(this)) return;
    const page = reset ? 1 : this.data.datePage + 1;
    const ticket = beginPageRequest(this, 'summary-data', () => [
      this.data.scopeType,
      this.data.scopeId,
      this.data.tab,
      this.data.from,
      this.data.to,
      this.data.incompleteOnly,
      this.data.includeMaskedPhone,
      this.data.memberSortIndex,
    ]);
    const result = await summaryService.byDate(this.data.scopeId, {
      from: this.data.from,
      to: this.data.to,
      incompleteOnly: this.data.incompleteOnly || undefined,
      page,
      pageSize: 20,
      sort: 'DATE_DESC',
    });
    if (!ticket.current()) return;
    const mapped: DateView[] = result.items.map((item) => ({
      ...item,
      rateLabel: formatCompletionRate(item.completionRate),
    }));
    const dateItems = reset ? mapped : this.data.dateItems.concat(mapped);
    this.setData({
      dateItems,
      datePage: result.page,
      dateHasMore: result.page * result.pageSize < result.total,
    });
  },

  async loadActivities(reset: boolean) {
    if (!pageRequestsActive(this)) return;
    const page = reset ? 1 : this.data.activityPage + 1;
    const ticket = beginPageRequest(this, 'summary-data', () => [
      this.data.scopeType,
      this.data.scopeId,
      this.data.tab,
      this.data.from,
      this.data.to,
      this.data.incompleteOnly,
      this.data.includeMaskedPhone,
      this.data.memberSortIndex,
    ]);
    const result = await summaryService.byActivity(this.data.scopeId, {
      from: this.data.from,
      to: this.data.to,
      page,
      pageSize: 20,
    });
    if (!ticket.current()) return;
    const mapped: ActivityView[] = result.items.map((item) => ({
      ...item,
      rateLabel: formatCompletionRate(item.completionRate),
    }));
    const activityItems = reset ? mapped : this.data.activityItems.concat(mapped);
    this.setData({
      activityItems,
      activityPage: result.page,
      activityHasMore: result.page * result.pageSize < result.total,
    });
  },

  async loadPresets() {
    if (!pageRequestsActive(this)) return;
    const ticket = beginPageRequest(this, 'summary-data', () => [
      this.data.scopeType,
      this.data.scopeId,
      this.data.tab,
      this.data.from,
      this.data.to,
      this.data.incompleteOnly,
      this.data.includeMaskedPhone,
      this.data.memberSortIndex,
    ]);
    const result = await summaryService.listPresets({
      scopeType: this.data.scopeType,
      scopeId: this.data.scopeId,
      page: 1,
      pageSize: 50,
    });
    if (!ticket.current()) return;
    this.setData({ presets: result.items || [] });
  },

  async loadMoreMembers() {
    if (!pageRequestsActive(this)) return;
    if (!this.data.memberHasMore || this.data.loadingMore) return;
    const ticket = beginPageRequest(this, 'summary-more', () => [
      this.data.scopeType,
      this.data.scopeId,
      this.data.tab,
      this.data.from,
      this.data.to,
      this.data.incompleteOnly,
      this.data.includeMaskedPhone,
      this.data.memberSortIndex,
    ]);
    this.setData({ loadingMore: true, error: '' });
    try {
      await this.loadMembers(false);
      if (!ticket.current()) return;
    } catch (error) {
      if (!ticket.current()) return;
      this.setData({ error: mapSummaryError(error) });
    } finally {
      if (!ticket.current()) return;
      this.setData({ loadingMore: false });
    }
  },

  async loadMoreDates() {
    if (!pageRequestsActive(this)) return;
    if (!this.data.dateHasMore || this.data.loadingMore) return;
    const ticket = beginPageRequest(this, 'summary-more', () => [
      this.data.scopeType,
      this.data.scopeId,
      this.data.tab,
      this.data.from,
      this.data.to,
      this.data.incompleteOnly,
      this.data.includeMaskedPhone,
      this.data.memberSortIndex,
    ]);
    this.setData({ loadingMore: true, error: '' });
    try {
      await this.loadDates(false);
      if (!ticket.current()) return;
    } catch (error) {
      if (!ticket.current()) return;
      this.setData({ error: mapSummaryError(error) });
    } finally {
      if (!ticket.current()) return;
      this.setData({ loadingMore: false });
    }
  },

  async loadMoreActivities() {
    if (!pageRequestsActive(this)) return;
    if (!this.data.activityHasMore || this.data.loadingMore) return;
    const ticket = beginPageRequest(this, 'summary-more', () => [
      this.data.scopeType,
      this.data.scopeId,
      this.data.tab,
      this.data.from,
      this.data.to,
      this.data.incompleteOnly,
      this.data.includeMaskedPhone,
      this.data.memberSortIndex,
    ]);
    this.setData({ loadingMore: true, error: '' });
    try {
      await this.loadActivities(false);
      if (!ticket.current()) return;
    } catch (error) {
      if (!ticket.current()) return;
      this.setData({ error: mapSummaryError(error) });
    } finally {
      if (!ticket.current()) return;
      this.setData({ loadingMore: false });
    }
  },

  async generateText() {
    if (!pageRequestsActive(this)) return;
    if (this.data.busy || this.data.scopeType !== 'ACTIVITY') return;
    const maxNames = Number(this.data.maxNames);
    if (!Number.isInteger(maxNames) || maxNames < 1 || maxNames > 30) {
      this.setData({ error: '最多显示人数须为 1–30' });
      return;
    }
    const ticket = beginPageRequest(this, 'summary-text', () => [
      this.data.scopeId,
      this.data.tab,
      this.data.textDate,
      this.data.maxNames,
    ]);
    this.setData({ busy: true, error: '' });
    try {
      const result = await summaryService.text(this.data.scopeId, {
        date: this.data.textDate,
        maxNames,
      });
      if (!ticket.current()) return;
      this.setData({
        textResult: result.text,
        textMeta: `未完成 ${result.incompleteCount} 人，省略 ${result.omittedCount} 人`,
      });
    } catch (error) {
      if (!ticket.current()) return;
      this.setData({ error: mapSummaryError(error) });
    } finally {
      if (!ticket.current()) return;
      this.setData({ busy: false });
    }
  },

  async copyText() {
    if (!pageRequestsActive(this)) return;
    if (!this.data.textResult || this.data.busy) return;
    const ticket = beginPageRequest(this, 'summary-copy', () => [
      this.data.scopeId,
      this.data.textResult,
    ]);
    this.setData({ busy: true, error: '' });
    try {
      await copyTextToClipboard(this.data.textResult);
      if (!ticket.current()) return;
      wx.showToast({ title: '已复制', icon: 'success' });
    } catch {
      if (!ticket.current()) return;
      this.setData({ error: '复制失败，请检查剪贴板权限后重试' });
    } finally {
      if (!ticket.current()) return;
      this.setData({ busy: false });
    }
  },

  async savePreset() {
    if (!pageRequestsActive(this)) return;
    if (this.data.busy) return;
    const name = this.data.presetName.trim();
    if (!name) {
      this.setData({ error: '请填写预设名称' });
      return;
    }
    const ticket = beginPageRequest(this, 'summary-save', () => [
      this.data.scopeType,
      this.data.scopeId,
      this.data.tab,
      this.data.from,
      this.data.to,
      this.data.incompleteOnly,
      this.data.includeMaskedPhone,
      this.data.memberSortIndex,
    ]);
    this.setData({ busy: true, error: '' });
    try {
      const dimension =
        this.data.scopeType === 'GROUP'
          ? 'ACTIVITY'
          : this.data.tab === 'dates'
            ? 'DATE'
            : 'MEMBER';
      await summaryService.savePreset({
        scopeType: this.data.scopeType,
        scopeId: this.data.scopeId,
        name,
        dimension,
        fields: defaultPresetFields(this.data.includeMaskedPhone),
        filters: {
          from: this.data.from,
          to: this.data.to,
          incompleteOnly: this.data.incompleteOnly || undefined,
        },
        sort:
          this.data.scopeType === 'ACTIVITY' && this.data.tab === 'dates'
            ? 'DATE_DESC'
            : MEMBER_SORTS[this.data.memberSortIndex],
      });
      if (!ticket.current()) return;
      wx.showToast({ title: '预设已保存', icon: 'success' });
      await this.loadPresets();
      if (!ticket.current()) return;
    } catch (error) {
      if (!ticket.current()) return;
      this.setData({ error: mapSummaryError(error) });
    } finally {
      if (!ticket.current()) return;
      this.setData({ busy: false });
    }
  },

  applyPreset(event: WechatMiniprogram.TouchEvent) {
    const id = String(event.currentTarget.dataset.id || '');
    const preset = this.data.presets.find((item) => item.id === id);
    if (!preset) return;
    const filters = preset.filters || {};
    const sortIndex = Math.max(0, MEMBER_SORTS.indexOf((preset.sort || 'COMPLETED_DESC') as SummarySort));
    const nextTab: TabKey =
      this.data.scopeType === 'GROUP'
        ? 'activities'
        : preset.dimension === 'DATE'
          ? 'dates'
          : 'members';
    this.setData({
      from: filters.from || this.data.from,
      to: filters.to || this.data.to,
      incompleteOnly: Boolean(filters.incompleteOnly),
      includeMaskedPhone: (preset.fields || []).includes('PHONE_MASKED'),
      memberSortIndex: sortIndex >= 0 ? sortIndex : 0,
      tab: nextTab,
      presetName: preset.name,
    });
    void this.reload();
  },

  openActivity(event: WechatMiniprogram.TouchEvent) {
    const id = String(event.currentTarget.dataset.id || '');
    if (!id) return;
    wx.navigateTo({ url: `${ROUTES.activityDetail}?id=${encodeURIComponent(id)}` });
  },

});
