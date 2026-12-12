import { request, AppError } from './http';

export type SummarySort =
  | 'COMPLETED_DESC'
  | 'COMPLETED_ASC'
  | 'SUBMISSIONS_DESC'
  | 'NAME_ASC'
  | 'DATE_ASC'
  | 'DATE_DESC';

export type SummaryDimension = 'MEMBER' | 'DATE' | 'ACTIVITY';
export type SummaryScope = 'ACTIVITY' | 'GROUP';
export type SummaryField =
  | 'NICKNAME'
  | 'PHONE_MASKED'
  | 'COMPLETED_DAYS'
  | 'SUBMISSION_COUNT'
  | 'COMPLETION_RATE'
  | 'MAX_STREAK'
  | 'FIRST_SUBMITTED_AT'
  | 'LAST_SUBMITTED_AT'
  | 'ATTACHMENT_COUNT';

export interface SummaryRangeQuery {
  from: string;
  to: string;
  page?: number;
  pageSize?: number;
  sort?: SummarySort;
  memberId?: string;
  incompleteOnly?: boolean;
  includeMaskedPhone?: boolean;
}

export interface SummaryOverview {
  participantCount: number;
  requiredDays: number;
  completedDays: number;
  completionRate: number;
  submissionCount: number;
  attachmentCount: number;
  maxStreak: number;
}

export interface SummaryMemberRow {
  userId: string;
  nickname: string | null;
  phoneMasked?: string | null;
  requiredDays: number;
  completedDays: number;
  submissionCount: number;
  completionRate: number;
  maxStreak: number;
  firstSubmittedAt: string | null;
  lastSubmittedAt: string | null;
  attachmentCount: number;
}

export interface SummaryDateRow {
  date: string;
  requiredMembers: number;
  completedMembers: number;
  incompleteMembers: number;
  submissionCount: number;
  attachmentCount: number;
  completionRate: number;
}

export interface SummaryActivityRow {
  activityId: string;
  title: string;
  requiredDays: number;
  completedDays: number;
  completionRate: number;
  submissionCount: number;
  attachmentCount: number;
  maxStreak: number;
  participantCount: number;
}

export interface SummaryPage<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface SummaryTextResult {
  text: string;
  omittedCount: number;
  incompleteCount: number;
}

export interface SummaryPreset {
  id: string;
  name: string;
  scopeType: SummaryScope;
  scopeId: string;
  dimension: SummaryDimension;
  fields: SummaryField[];
  filters: {
    from?: string;
    to?: string;
    memberId?: string;
    incompleteOnly?: boolean;
  };
  sort: SummarySort | null;
}

export interface SaveSummaryPresetInput {
  scopeType: SummaryScope;
  scopeId: string;
  name: string;
  dimension: SummaryDimension;
  fields: SummaryField[];
  filters?: SummaryPreset['filters'];
  sort?: SummarySort;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MS_DAY = 86_400_000;

function qs(params: Record<string, string | number | boolean | undefined>): string {
  const parts: string[] = [];
  Object.keys(params).forEach((key) => {
    const value = params[key];
    if (value === undefined || value === '') return;
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  });
  return parts.length ? `?${parts.join('&')}` : '';
}

export function formatCompletionRate(rate: number): string {
  if (!Number.isFinite(rate)) return '—';
  return `${(Math.max(0, rate) * 100).toFixed(2)}%`;
}

export function formatSummaryTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return iso;
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function defaultSummaryRange(now = new Date()): { from: string; to: string } {
  const pad = (n: number) => String(n).padStart(2, '0');
  const from = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`;
  const to = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  return { from, to };
}

export function validateSummaryRange(from: string, to: string): string {
  if (!DATE_RE.test(from) || !DATE_RE.test(to)) return '请选择有效的起止日期';
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return '日期无效';
  if (end < start) return '结束日期不能早于开始日期';
  const days = Math.floor((end - start) / MS_DAY) + 1;
  if (days > 366) return '查询区间最长 366 天';
  return '';
}

export function summarizeOverviewMetrics(
  overview: SummaryOverview,
): Array<{ key: string; label: string; value: string }> {
  return [
    { key: 'participants', label: '参与人数', value: String(overview.participantCount) },
    { key: 'required', label: '应完成成员日', value: String(overview.requiredDays) },
    { key: 'completed', label: '已完成成员日', value: String(overview.completedDays) },
    { key: 'rate', label: '完成率', value: formatCompletionRate(overview.completionRate) },
    { key: 'submissions', label: '提交次数', value: String(overview.submissionCount) },
    { key: 'attachments', label: '附件数', value: String(overview.attachmentCount) },
    { key: 'streak', label: '最长连续', value: String(overview.maxStreak) },
  ];
}

/** Never auto-request masked phone; only when user explicitly enables it. */
export function shouldRequestMaskedPhone(userEnabled: boolean): boolean {
  return userEnabled === true;
}

export function mapSummaryError(error: unknown): string {
  if (!(error instanceof AppError)) return '汇总加载失败，请重试';
  if (error.code === 'FORBIDDEN') return '无权查看敏感字段（如脱敏手机号）';
  if (error.code === 'RESOURCE_NOT_FOUND') return '汇总资源不存在或无发起人权限';
  if (error.code === 'VALIDATION_FAILED') return error.message || '汇总参数无效';
  if (error.code === 'CONFLICT') return error.message || '预设名称冲突，请更换名称或内容';
  if (error.code === 'TIMEOUT' || error.code === 'NETWORK_ERROR') return error.message;
  return error.message || '汇总加载失败，请重试';
}

export function copyTextToClipboard(text: string): Promise<void> {
  return new Promise((resolve, reject) => {
    wx.setClipboardData({
      data: text,
      success: () => resolve(),
      fail: (err) => reject(err),
    });
  });
}

const DEFAULT_FIELDS: SummaryField[] = [
  'NICKNAME',
  'COMPLETED_DAYS',
  'SUBMISSION_COUNT',
  'COMPLETION_RATE',
  'MAX_STREAK',
];

export function defaultPresetFields(includePhone: boolean): SummaryField[] {
  return includePhone ? [...DEFAULT_FIELDS, 'PHONE_MASKED'] : [...DEFAULT_FIELDS];
}

export const summaryService = {
  overview: (activityId: string, query: SummaryRangeQuery) =>
    request<SummaryOverview>({
      path: `/activities/${encodeURIComponent(activityId)}/summaries/overview${qs({
        from: query.from,
        to: query.to,
        memberId: query.memberId,
      })}`,
      showErrorToast: false,
    }),

  byMember: (activityId: string, query: SummaryRangeQuery) =>
    request<SummaryPage<SummaryMemberRow>>({
      path: `/activities/${encodeURIComponent(activityId)}/summaries/by-member${qs({
        from: query.from,
        to: query.to,
        page: query.page || 1,
        pageSize: query.pageSize || 20,
        sort: query.sort,
        memberId: query.memberId,
        incompleteOnly: query.incompleteOnly,
        includeMaskedPhone: shouldRequestMaskedPhone(Boolean(query.includeMaskedPhone))
          ? true
          : undefined,
      })}`,
      showErrorToast: false,
    }),

  byDate: (activityId: string, query: SummaryRangeQuery) =>
    request<SummaryPage<SummaryDateRow>>({
      path: `/activities/${encodeURIComponent(activityId)}/summaries/by-date${qs({
        from: query.from,
        to: query.to,
        page: query.page || 1,
        pageSize: query.pageSize || 20,
        sort: query.sort || 'DATE_DESC',
        memberId: query.memberId,
        incompleteOnly: query.incompleteOnly,
      })}`,
      showErrorToast: false,
    }),

  byActivity: (groupId: string, query: SummaryRangeQuery) =>
    request<SummaryPage<SummaryActivityRow>>({
      path: `/groups/${encodeURIComponent(groupId)}/summaries/by-activity${qs({
        from: query.from,
        to: query.to,
        page: query.page || 1,
        pageSize: query.pageSize || 20,
        sort: query.sort,
        memberId: query.memberId,
      })}`,
      showErrorToast: false,
    }),

  text: (activityId: string, input: { date: string; maxNames?: number }) =>
    request<SummaryTextResult, { date: string; maxNames?: number }>({
      path: `/activities/${encodeURIComponent(activityId)}/summaries/text`,
      method: 'POST',
      data: input,
      showErrorToast: false,
    }),

  savePreset: (input: SaveSummaryPresetInput) =>
    request<SummaryPreset, SaveSummaryPresetInput>({
      path: '/summary-presets',
      method: 'POST',
      data: input,
      showErrorToast: false,
    }),

  listPresets: (query: {
    scopeType?: SummaryScope;
    scopeId?: string;
    page?: number;
    pageSize?: number;
  } = {}) =>
    request<SummaryPage<SummaryPreset>>({
      path: `/summary-presets${qs({
        scopeType: query.scopeType,
        scopeId: query.scopeId,
        page: query.page || 1,
        pageSize: query.pageSize || 20,
      })}`,
      showErrorToast: false,
    }),
};
