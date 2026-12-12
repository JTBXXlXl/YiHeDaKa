import {
  EXPORT_POLL_MS,
  canCancelExport,
  canDownloadExport,
  defaultFieldsForType,
  downloadExportFile,
  exportService,
  exportTypeLabel,
  exportTypesForScope,
  fieldOptionsForType,
  fieldsRequireSensitiveConfirm,
  formatExportProgress,
  formatExportStatus,
  isGroupCompletionExport,
  mapExportError,
  shouldPollExportJobs,
  supportsIncompleteOnly,
  supportsSort,
  validateCreateExportInput,
  type CompletionExportPeriod,
  type CompletionExportScope,
  type ExportField,
  type ExportJob,
  type ExportType,
  type FieldOption,
} from '../../services/export';
import { defaultSummaryRange, type SummarySort } from '../../services/summary';
import { newIdempotencyKey } from '../../utils/idempotency';

interface FieldView extends FieldOption {
  checked: boolean;
}

interface JobView extends ExportJob {
  statusLabel: string;
  progressLabel: string;
  createdLabel: string;
  expiresLabel: string;
  progressPct: number;
  canCancel: boolean;
  canDownload: boolean;
}

const MEMBER_SORTS: SummarySort[] = [
  'COMPLETED_DESC',
  'COMPLETED_ASC',
  'SUBMISSIONS_DESC',
  'NAME_ASC',
];
const DATE_SORTS: SummarySort[] = ['DATE_DESC', 'DATE_ASC'];

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function formatTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return String(iso);
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function toJobView(job: ExportJob): JobView {
  return {
    ...job,
    statusLabel: formatExportStatus(job.status),
    progressLabel: formatExportProgress(job),
    createdLabel: formatTime(job.createdAt),
    expiresLabel: formatTime(job.expiresAt),
    progressPct: Math.max(0, Math.min(100, Math.round(job.progress || 0))),
    canCancel: canCancelExport(job.status),
    canDownload: canDownloadExport(job.status),
  };
}

Page({
  pollTimer: null as ReturnType<typeof setInterval> | null,
  pendingKey: '' as string,

  data: {
    scopeType: 'ACTIVITY' as 'ACTIVITY' | 'GROUP',
    scopeId: '',
    typeOptions: [] as ExportType[],
    typeLabels: [] as string[],
    typeIndex: 0,
    from: '',
    to: '',
    fieldOptions: [] as FieldView[],
    incompleteOnly: false,
    showFilters: true,
    showSort: true,
    showCompletionFilters: false,
    sortLabels: ['完成天数↓', '完成天数↑', '提交次数↓', '昵称↑'] as string[],
    sortIndex: 0,
    completionScopeType: 'GROUP' as CompletionExportScope,
    completionPeriodType: 'WEEK' as CompletionExportPeriod,
    completionScopeId: '',
    completionMemberId: '',
    completionCategoryId: '',
    completionScopeLabels: ['圈子', '计划', '任务'] as string[],
    completionScopeKeys: ['GROUP', 'PLAN', 'TASK'] as CompletionExportScope[],
    completionScopeIndex: 0,
    completionPeriodLabels: ['按日', '按周', '按月', '整段'] as string[],
    completionPeriodKeys: ['DAY', 'WEEK', 'MONTH', 'CUSTOM'] as CompletionExportPeriod[],
    completionPeriodIndex: 1,
    loading: true,
    loadingMore: false,
    creating: false,
    busyId: '',
    error: '',
    jobs: [] as JobView[],
    page: 1,
    hasMore: false,
  },

  onLoad(options: {
    activityId?: string;
    groupId?: string;
    exportType?: string;
    scopeType?: string;
    scopeId?: string;
    periodType?: string;
    from?: string;
    to?: string;
    memberId?: string;
    categoryId?: string;
  }) {
    const range = defaultSummaryRange();
    const scopeType = options.groupId ? 'GROUP' : 'ACTIVITY';
    const scopeId = options.groupId || options.activityId || '';
    const typeOptions = exportTypesForScope(scopeType);
    let typeIndex = 0;
    if (options.exportType && typeOptions.includes(options.exportType as ExportType)) {
      typeIndex = typeOptions.indexOf(options.exportType as ExportType);
    }
    const completionScopeType = (
      options.scopeType === 'TASK' || options.scopeType === 'PLAN' || options.scopeType === 'GROUP'
        ? options.scopeType
        : 'GROUP'
    ) as CompletionExportScope;
    const completionPeriodType = (
      options.periodType === 'DAY' ||
      options.periodType === 'WEEK' ||
      options.periodType === 'MONTH' ||
      options.periodType === 'CUSTOM'
        ? options.periodType
        : 'WEEK'
    ) as CompletionExportPeriod;
    this.setData({
      scopeType,
      scopeId,
      typeOptions,
      typeLabels: typeOptions.map(exportTypeLabel),
      typeIndex,
      from: options.from || range.from,
      to: options.to || range.to,
      completionScopeType,
      completionPeriodType,
      completionScopeId: options.scopeId || '',
      completionMemberId: options.memberId || '',
      completionCategoryId: options.categoryId || '',
      completionScopeIndex: ['GROUP', 'PLAN', 'TASK'].indexOf(completionScopeType),
      completionPeriodIndex: ['DAY', 'WEEK', 'MONTH', 'CUSTOM'].indexOf(completionPeriodType),
    });
    this.applyType(typeOptions[typeIndex] || typeOptions[0]);
    if (!scopeId) {
      this.setData({ loading: false, error: '缺少活动或圈子 ID' });
      return;
    }
    void this.reloadJobs();
  },

  onShow() {
    this.ensurePolling();
  },

  onHide() {
    this.stopPolling();
  },

  onUnload() {
    this.stopPolling();
  },

  onPullDownRefresh() {
    void this.reloadJobs().finally(() => wx.stopPullDownRefresh());
  },

  currentType(): ExportType {
    return this.data.typeOptions[this.data.typeIndex] || 'MEMBER';
  },

  applyType(type: ExportType) {
    const defaults = new Set(defaultFieldsForType(type));
    const fieldOptions = fieldOptionsForType(type).map((item) => ({
      ...item,
      checked: defaults.has(item.key),
    }));
    const showFilters = supportsIncompleteOnly(type);
    const showSort = supportsSort(type);
    const showCompletionFilters = isGroupCompletionExport(type);
    const sortLabels =
      type === 'DATE' ? ['日期↓', '日期↑'] : ['完成天数↓', '完成天数↑', '提交次数↓', '昵称↑'];
    this.setData({
      fieldOptions,
      incompleteOnly: false,
      showFilters,
      showSort,
      showCompletionFilters,
      sortLabels,
      sortIndex: 0,
    });
  },

  onCompletionScope(event: WechatMiniprogram.PickerChange) {
    const index = Number(event.detail.value) || 0;
    const key = this.data.completionScopeKeys[index] || 'GROUP';
    this.setData({
      completionScopeIndex: index,
      completionScopeType: key,
      completionScopeId: key === 'GROUP' ? '' : this.data.completionScopeId,
    });
    this.pendingKey = '';
  },

  onCompletionPeriod(event: WechatMiniprogram.PickerChange) {
    const index = Number(event.detail.value) || 0;
    this.setData({
      completionPeriodIndex: index,
      completionPeriodType: this.data.completionPeriodKeys[index] || 'WEEK',
    });
    this.pendingKey = '';
  },

  onCompletionScopeId(event: WechatMiniprogram.Input) {
    this.setData({ completionScopeId: event.detail.value.trim() });
    this.pendingKey = '';
  },

  onType(event: WechatMiniprogram.PickerChange) {
    const typeIndex = Number(event.detail.value) || 0;
    this.setData({ typeIndex });
    this.applyType(this.data.typeOptions[typeIndex]);
    this.pendingKey = '';
  },

  onFrom(event: WechatMiniprogram.PickerChange) {
    this.setData({ from: String(event.detail.value || '') });
    this.pendingKey = '';
  },

  onTo(event: WechatMiniprogram.PickerChange) {
    this.setData({ to: String(event.detail.value || '') });
    this.pendingKey = '';
  },

  onIncomplete(event: WechatMiniprogram.SwitchChange) {
    this.setData({ incompleteOnly: Boolean(event.detail.value) });
    this.pendingKey = '';
  },

  onSort(event: WechatMiniprogram.PickerChange) {
    this.setData({ sortIndex: Number(event.detail.value) || 0 });
    this.pendingKey = '';
  },

  onFieldToggle(event: WechatMiniprogram.SwitchChange) {
    const key = String(event.currentTarget.dataset.key || '') as ExportField;
    const checked = Boolean(event.detail.value);
    const fieldOptions = this.data.fieldOptions.map((item) =>
      item.key === key ? { ...item, checked } : item,
    );
    this.setData({ fieldOptions });
    this.pendingKey = '';
  },

  selectedFields(): ExportField[] {
    return this.data.fieldOptions.filter((item) => item.checked).map((item) => item.key);
  },

  buildInput(sensitiveConfirmed?: boolean) {
    const exportType = this.currentType();
    const fields = this.selectedFields();
    const sorts = exportType === 'DATE' ? DATE_SORTS : MEMBER_SORTS;
    const input = {
      activityId: this.data.scopeType === 'ACTIVITY' ? this.data.scopeId : undefined,
      groupId: this.data.scopeType === 'GROUP' ? this.data.scopeId : undefined,
      exportType,
      from: this.data.from,
      to: this.data.to,
      fields,
      incompleteOnly:
        supportsIncompleteOnly(exportType) && this.data.incompleteOnly ? true : undefined,
      sort: supportsSort(exportType) ? sorts[this.data.sortIndex] : undefined,
      sensitiveConfirmed:
        fieldsRequireSensitiveConfirm(fields) && sensitiveConfirmed ? true : undefined,
      scopeType: isGroupCompletionExport(exportType) ? this.data.completionScopeType : undefined,
      scopeId:
        isGroupCompletionExport(exportType) && this.data.completionScopeType !== 'GROUP'
          ? this.data.completionScopeId || undefined
          : undefined,
      periodType: isGroupCompletionExport(exportType)
        ? this.data.completionPeriodType
        : undefined,
      memberId:
        isGroupCompletionExport(exportType) && this.data.completionMemberId
          ? this.data.completionMemberId
          : undefined,
      categoryId:
        isGroupCompletionExport(exportType) && this.data.completionCategoryId
          ? this.data.completionCategoryId
          : undefined,
    };
    return input;
  },

  async submitExport() {
    if (this.data.creating || !this.data.scopeId) return;
    const draft = this.buildInput(true);
    const precheck = validateCreateExportInput(draft, this.data.scopeType);
    if (precheck) {
      this.setData({ error: precheck });
      return;
    }

    const proceed = async (sensitiveConfirmed: boolean) => {
      const input = this.buildInput(sensitiveConfirmed);
      const error = validateCreateExportInput(input, this.data.scopeType);
      if (error) {
        this.setData({ error });
        return;
      }
      this.setData({ creating: true, error: '' });
      try {
        if (!this.pendingKey) {
          this.pendingKey = await newIdempotencyKey('export');
        }
        const key = this.pendingKey;
        await exportService.create(input, key);
        this.pendingKey = '';
        wx.showToast({ title: '已创建导出', icon: 'success' });
        await this.reloadJobs();
      } catch (error) {
        this.setData({ error: mapExportError(error) });
      } finally {
        this.setData({ creating: false });
      }
    };

    if (fieldsRequireSensitiveConfirm(draft.fields)) {
      wx.showModal({
        title: '敏感字段确认',
        content: '导出将包含脱敏手机号。确认已获得合法使用依据并继续？',
        confirmText: '确认导出',
        success: (res) => {
          if (res.confirm) void proceed(true);
        },
      });
      return;
    }
    await proceed(false);
  },

  async reloadJobs() {
    this.setData({ loading: true, error: '', page: 1 });
    try {
      const page = await exportService.list(1, 20);
      this.setData({
        jobs: page.items.map(toJobView),
        page: page.page,
        hasMore: page.page * page.pageSize < page.total,
        loading: false,
      });
      this.ensurePolling();
    } catch (error) {
      this.setData({ loading: false, error: mapExportError(error) });
      this.stopPolling();
    }
  },

  async loadMore() {
    if (this.data.loadingMore || !this.data.hasMore) return;
    this.setData({ loadingMore: true });
    try {
      const next = this.data.page + 1;
      const page = await exportService.list(next, 20);
      this.setData({
        jobs: [...this.data.jobs, ...page.items.map(toJobView)],
        page: page.page,
        hasMore: page.page * page.pageSize < page.total,
      });
      this.ensurePolling();
    } catch (error) {
      this.setData({ error: mapExportError(error) });
    } finally {
      this.setData({ loadingMore: false });
    }
  },

  async refreshActiveJobs() {
    if (!shouldPollExportJobs(this.data.jobs)) {
      this.stopPolling();
      return;
    }
    try {
      const page = await exportService.list(1, Math.max(20, this.data.jobs.length));
      const fresh = page.items.map(toJobView);
      const byId = new Map(fresh.map((item) => [item.id, item]));
      const merged = this.data.jobs.map((job) => byId.get(job.id) || job);
      // prepend any brand-new jobs from page 1
      fresh.forEach((item) => {
        if (!merged.some((job) => job.id === item.id)) merged.unshift(item);
      });
      this.setData({ jobs: merged });
      if (!shouldPollExportJobs(merged)) this.stopPolling();
    } catch {
      // keep polling; transient errors should not spam toast
    }
  },

  ensurePolling() {
    if (!shouldPollExportJobs(this.data.jobs)) {
      this.stopPolling();
      return;
    }
    if (this.pollTimer) return;
    this.pollTimer = setInterval(() => {
      void this.refreshActiveJobs();
    }, EXPORT_POLL_MS);
  },

  stopPolling() {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  },

  async cancelJob(event: WechatMiniprogram.TouchEvent) {
    const id = String(event.currentTarget.dataset.id || '');
    if (!id || this.data.busyId) return;
    this.setData({ busyId: id, error: '' });
    try {
      const job = await exportService.cancel(id);
      this.setData({
        jobs: this.data.jobs.map((item) => (item.id === id ? toJobView(job) : item)),
      });
      this.ensurePolling();
      wx.showToast({ title: '已取消', icon: 'success' });
    } catch (error) {
      this.setData({ error: mapExportError(error) });
    } finally {
      this.setData({ busyId: '' });
    }
  },

  async downloadJob(event: WechatMiniprogram.TouchEvent) {
    const id = String(event.currentTarget.dataset.id || '');
    if (!id || this.data.busyId) return;
    const current = this.data.jobs.find((item) => item.id === id);
    if (current && current.status === 'EXPIRED') {
      this.setData({ error: '文件已过期，无法下载' });
      return;
    }
    this.setData({ busyId: id, error: '' });
    try {
      const { url } = await exportService.downloadUrl(id);
      await downloadExportFile(url);
    } catch (error) {
      this.setData({ error: mapExportError(error) });
    } finally {
      this.setData({ busyId: '' });
    }
  },
});
