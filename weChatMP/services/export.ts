import { env } from '../config/env';
import { request, AppError } from './http';
import { validateSummaryRange, type SummarySort } from './summary';

export type ExportType = 'MEMBER' | 'DATE' | 'ACTIVITY' | 'RECORD' | 'GROUP_COMPLETION';

export type CompletionExportScope = 'GROUP' | 'TASK' | 'PLAN';
export type CompletionExportPeriod = 'DAY' | 'WEEK' | 'MONTH' | 'CUSTOM';

export type ExportField =
  | 'NICKNAME'
  | 'PHONE_MASKED'
  | 'COMPLETED_DAYS'
  | 'SUBMISSION_COUNT'
  | 'COMPLETION_RATE'
  | 'MAX_STREAK'
  | 'FIRST_SUBMITTED_AT'
  | 'LAST_SUBMITTED_AT'
  | 'ATTACHMENT_COUNT'
  | 'DATE'
  | 'REQUIRED_MEMBERS'
  | 'COMPLETED_MEMBERS'
  | 'INCOMPLETE_MEMBERS'
  | 'ACTIVITY_TITLE'
  | 'PARTICIPANT_COUNT'
  | 'REQUIRED_DAYS'
  | 'COMPLETED_STATUS'
  | 'SUBMITTED_AT'
  | 'TEXT_SUMMARY'
  | 'FILE_COUNT'
  | 'FROM'
  | 'TO'
  | 'MEMBER_COUNT'
  | 'REQUIRED_MEMBER_DAYS'
  | 'COMPLETED_MEMBER_DAYS'
  | 'VALID_SUBMISSION_COUNT'
  | 'ELIGIBLE_SUBMISSION_COUNT';

export type ExportStatus =
  | 'PENDING'
  | 'PROCESSING'
  | 'SUCCEEDED'
  | 'FAILED'
  | 'CANCELLED'
  | 'EXPIRED';

export interface CreateExportInput {
  activityId?: string;
  groupId?: string;
  exportType: ExportType;
  from: string;
  to: string;
  fields: ExportField[];
  sort?: SummarySort;
  memberId?: string;
  incompleteOnly?: boolean;
  sensitiveConfirmed?: boolean;
  /** M14-FE-04 GROUP_COMPLETION */
  scopeType?: CompletionExportScope;
  scopeId?: string;
  periodType?: CompletionExportPeriod;
  categoryId?: string;
}

export interface ExportJob {
  id: string;
  status: ExportStatus;
  progress: number;
  rowCount: number | null;
  expiresAt: string | null;
  errorCode: string | null;
  createdAt: string;
  finishedAt: string | null;
}

export interface ExportJobPage {
  items: ExportJob[];
  total: number;
  page: number;
  pageSize: number;
}

export interface ExportDownload {
  url: string;
  expiresAt: string;
}

export interface FieldOption {
  key: ExportField;
  label: string;
  sensitive?: boolean;
}

/** Poll interval within the 5–10s contract window. */
export const EXPORT_POLL_MS = 8000;

const TERMINAL: ExportStatus[] = ['SUCCEEDED', 'FAILED', 'CANCELLED', 'EXPIRED'];

const MEMBER_FIELDS: FieldOption[] = [
  { key: 'NICKNAME', label: '昵称' },
  { key: 'PHONE_MASKED', label: '脱敏手机号', sensitive: true },
  { key: 'COMPLETED_DAYS', label: '完成天数' },
  { key: 'SUBMISSION_COUNT', label: '提交次数' },
  { key: 'COMPLETION_RATE', label: '完成率' },
  { key: 'MAX_STREAK', label: '最长连续' },
  { key: 'FIRST_SUBMITTED_AT', label: '首次提交' },
  { key: 'LAST_SUBMITTED_AT', label: '末次提交' },
  { key: 'ATTACHMENT_COUNT', label: '附件数' },
];

const DATE_FIELDS: FieldOption[] = [
  { key: 'DATE', label: '日期' },
  { key: 'REQUIRED_MEMBERS', label: '应完成人数' },
  { key: 'COMPLETED_MEMBERS', label: '已完成人数' },
  { key: 'INCOMPLETE_MEMBERS', label: '未完成人数' },
  { key: 'SUBMISSION_COUNT', label: '提交次数' },
  { key: 'ATTACHMENT_COUNT', label: '附件数' },
  { key: 'COMPLETION_RATE', label: '完成率' },
];

const ACTIVITY_FIELDS: FieldOption[] = [
  { key: 'ACTIVITY_TITLE', label: '活动名称' },
  { key: 'PARTICIPANT_COUNT', label: '参与人数' },
  { key: 'REQUIRED_DAYS', label: '应完成日' },
  { key: 'COMPLETED_DAYS', label: '完成日' },
  { key: 'COMPLETION_RATE', label: '完成率' },
  { key: 'SUBMISSION_COUNT', label: '提交次数' },
  { key: 'ATTACHMENT_COUNT', label: '附件数' },
];

const RECORD_FIELDS: FieldOption[] = [
  { key: 'NICKNAME', label: '昵称' },
  { key: 'PHONE_MASKED', label: '脱敏手机号', sensitive: true },
  { key: 'DATE', label: '业务日期' },
  { key: 'COMPLETED_STATUS', label: '完成状态' },
  { key: 'SUBMITTED_AT', label: '提交时间' },
  { key: 'TEXT_SUMMARY', label: '正文摘要' },
  { key: 'FILE_COUNT', label: '附件数' },
];

const GROUP_COMPLETION_FIELDS: FieldOption[] = [
  { key: 'FROM', label: '开始日期' },
  { key: 'TO', label: '结束日期' },
  { key: 'MEMBER_COUNT', label: '成员数' },
  { key: 'REQUIRED_MEMBER_DAYS', label: '应完成成员日' },
  { key: 'COMPLETED_MEMBER_DAYS', label: '已完成成员日' },
  { key: 'COMPLETION_RATE', label: '完成率' },
  { key: 'VALID_SUBMISSION_COUNT', label: '有效提交次数' },
  { key: 'ELIGIBLE_SUBMISSION_COUNT', label: '入榜提交次数' },
];

export function validateExportRange(from: string, to: string): string {
  return validateSummaryRange(from, to);
}

export function exportTypesForScope(scope: 'ACTIVITY' | 'GROUP'): ExportType[] {
  return scope === 'GROUP' ? ['ACTIVITY', 'GROUP_COMPLETION'] : ['MEMBER', 'DATE', 'RECORD'];
}

export function fieldOptionsForType(type: ExportType): FieldOption[] {
  if (type === 'MEMBER') return MEMBER_FIELDS.map((item) => ({ ...item }));
  if (type === 'DATE') return DATE_FIELDS.map((item) => ({ ...item }));
  if (type === 'ACTIVITY') return ACTIVITY_FIELDS.map((item) => ({ ...item }));
  if (type === 'GROUP_COMPLETION') return GROUP_COMPLETION_FIELDS.map((item) => ({ ...item }));
  return RECORD_FIELDS.map((item) => ({ ...item }));
}

export function defaultFieldsForType(type: ExportType): ExportField[] {
  if (type === 'MEMBER') {
    return ['NICKNAME', 'COMPLETED_DAYS', 'SUBMISSION_COUNT', 'COMPLETION_RATE', 'MAX_STREAK'];
  }
  if (type === 'DATE') {
    return [
      'DATE',
      'REQUIRED_MEMBERS',
      'COMPLETED_MEMBERS',
      'INCOMPLETE_MEMBERS',
      'SUBMISSION_COUNT',
      'COMPLETION_RATE',
    ];
  }
  if (type === 'ACTIVITY') {
    return [
      'ACTIVITY_TITLE',
      'PARTICIPANT_COUNT',
      'REQUIRED_DAYS',
      'COMPLETED_DAYS',
      'COMPLETION_RATE',
      'SUBMISSION_COUNT',
    ];
  }
  if (type === 'GROUP_COMPLETION') {
    return [
      'FROM',
      'TO',
      'MEMBER_COUNT',
      'REQUIRED_MEMBER_DAYS',
      'COMPLETED_MEMBER_DAYS',
      'COMPLETION_RATE',
      'VALID_SUBMISSION_COUNT',
      'ELIGIBLE_SUBMISSION_COUNT',
    ];
  }
  return ['NICKNAME', 'DATE', 'COMPLETED_STATUS', 'SUBMITTED_AT', 'TEXT_SUMMARY', 'FILE_COUNT'];
}

export function fieldsRequireSensitiveConfirm(fields: ExportField[]): boolean {
  return fields.includes('PHONE_MASKED');
}

export function supportsIncompleteOnly(type: ExportType): boolean {
  return type === 'MEMBER' || type === 'DATE';
}

export function supportsSort(type: ExportType): boolean {
  return type === 'MEMBER' || type === 'DATE';
}

export function isGroupCompletionExport(type: ExportType): boolean {
  return type === 'GROUP_COMPLETION';
}

export function isTerminalExportStatus(status: ExportStatus): boolean {
  return TERMINAL.includes(status);
}

export function shouldPollExportJobs(jobs: Array<{ status: ExportStatus }>): boolean {
  return jobs.some((job) => job.status === 'PENDING' || job.status === 'PROCESSING');
}

export function canCancelExport(status: ExportStatus): boolean {
  return status === 'PENDING' || status === 'PROCESSING';
}

export function canDownloadExport(status: ExportStatus): boolean {
  return status === 'SUCCEEDED';
}

export function formatExportStatus(status: ExportStatus): string {
  if (status === 'PENDING') return '排队中';
  if (status === 'PROCESSING') return '生成中';
  if (status === 'SUCCEEDED') return '已完成';
  if (status === 'FAILED') return '失败';
  if (status === 'CANCELLED') return '已取消';
  if (status === 'EXPIRED') return '已过期';
  return status;
}

export function formatExportProgress(job: ExportJob): string {
  if (job.status === 'SUCCEEDED') {
    return job.rowCount != null ? `完成 · ${job.rowCount} 行` : '完成';
  }
  if (job.status === 'PROCESSING' || job.status === 'PENDING') {
    const pct = Math.max(0, Math.min(100, Math.round(job.progress || 0)));
    return `${formatExportStatus(job.status)} · ${pct}%`;
  }
  if (job.status === 'FAILED') {
    return job.errorCode ? `失败 · ${job.errorCode}` : '失败';
  }
  return formatExportStatus(job.status);
}

export function exportTypeLabel(type: ExportType): string {
  if (type === 'MEMBER') return '按成员';
  if (type === 'DATE') return '按日期';
  if (type === 'ACTIVITY') return '按活动';
  if (type === 'GROUP_COMPLETION') return '完成统计';
  return '逐条记录';
}

export function validateCreateExportInput(
  input: CreateExportInput,
  scope: 'ACTIVITY' | 'GROUP',
): string {
  const rangeError = validateExportRange(input.from, input.to);
  if (rangeError) return rangeError;
  if (!input.fields.length) return '请至少选择一个导出字段';
  if (new Set(input.fields).size !== input.fields.length) return '字段不能重复';
  const allowed = new Set(fieldOptionsForType(input.exportType).map((item) => item.key));
  if (input.fields.some((field) => !allowed.has(field))) return '所选字段与导出类型不匹配';
  if (!exportTypesForScope(scope).includes(input.exportType)) return '当前范围不支持该导出类型';
  if (scope === 'GROUP') {
    if (!input.groupId || input.activityId) return '圈子导出需指定 groupId';
  } else if (!input.activityId || input.groupId) {
    return '活动导出需指定 activityId';
  }
  if (input.exportType === 'RECORD' && (input.sort || input.incompleteOnly)) {
    return '逐条记录导出不支持排序或未完成筛选';
  }
  if (input.exportType === 'GROUP_COMPLETION') {
    if (input.sort || input.incompleteOnly) return '完成统计导出不支持排序或未完成筛选';
    if (!input.scopeType || !input.periodType) return '请选择完成统计范围与周期';
    if (input.scopeType === 'GROUP' && input.scopeId) return '圈子范围不要传 scopeId';
    if (input.scopeType !== 'GROUP' && !input.scopeId) return '任务/计划导出需指定 scopeId';
  }
  if (fieldsRequireSensitiveConfirm(input.fields) && input.sensitiveConfirmed !== true) {
    return '导出脱敏手机号前需二次确认';
  }
  return '';
}

export function mapExportError(error: unknown): string {
  if (!(error instanceof AppError)) return '导出失败，请重试';
  if (error.code === 'FORBIDDEN') return '无权导出敏感字段或未二次确认';
  if (error.code === 'RESOURCE_NOT_FOUND') return '导出对象不存在或无权限';
  if (error.code === 'VALIDATION_FAILED') return error.message || '导出参数无效';
  if (error.code === 'CONFLICT') {
    if (/过期|expire/i.test(error.message)) return '文件已过期，无法下载';
    if (/取消|cancel/i.test(error.message)) return '当前状态不可取消';
    if (/校准|事实/i.test(error.message)) return '统计事实尚未校准，请稍后重试';
    return error.message || '导出冲突，请更换条件或稍后重试';
  }
  if (error.code === 'SERVICE_UNAVAILABLE') return '文件存储暂不可用，请稍后重试';
  if (error.code === 'TIMEOUT' || error.code === 'NETWORK_ERROR') return error.message;
  return error.message || '导出失败，请重试';
}

/** Local storage returns `/api/v1/...`; COS returns absolute https. Never cache either. */
export function resolveExportDownloadUrl(url: string): string {
  if (/^https?:\/\//i.test(url)) return url;
  const base = env.apiBaseUrl.replace(/\/api\/v1\/?$/, '');
  return `${base}${url.startsWith('/') ? '' : '/'}${url}`;
}

/** Fetch a short-lived URL and open the XLSX; never persist the signed URL. */
export function downloadExportFile(url: string): Promise<string> {
  const absolute = resolveExportDownloadUrl(url);
  return new Promise((resolve, reject) => {
    wx.downloadFile({
      url: absolute,
      success: (res) => {
        if (res.statusCode && res.statusCode >= 400) {
          reject(new AppError('下载失败', 'DOWNLOAD_FAILED'));
          return;
        }
        wx.openDocument({
          filePath: res.tempFilePath,
          fileType: 'xlsx',
          showMenu: true,
          success: () => resolve(res.tempFilePath),
          fail: (err) => reject(err),
        });
      },
      fail: (err) => reject(err),
    });
  });
}

export const exportService = {
  create: (input: CreateExportInput, key: string) =>
    request<ExportJob, CreateExportInput>({
      path: '/export-jobs',
      method: 'POST',
      data: input,
      header: { 'Idempotency-Key': key },
      showErrorToast: false,
    }),

  list: (page = 1, pageSize = 20) =>
    request<ExportJobPage>({
      path: `/export-jobs?page=${page}&pageSize=${pageSize}`,
      showErrorToast: false,
    }),

  get: (id: string) =>
    request<ExportJob>({
      path: `/export-jobs/${encodeURIComponent(id)}`,
      showErrorToast: false,
    }),

  cancel: (id: string) =>
    request<ExportJob>({
      path: `/export-jobs/${encodeURIComponent(id)}/cancel`,
      method: 'POST',
      showErrorToast: false,
    }),

  downloadUrl: (id: string) =>
    request<ExportDownload>({
      path: `/export-jobs/${encodeURIComponent(id)}/download-url`,
      showErrorToast: false,
    }),
};
