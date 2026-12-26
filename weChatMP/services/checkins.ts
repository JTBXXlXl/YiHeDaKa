import { request, AppError } from './http';
import type { Activity, ContentPart, ContentRule } from './activities';
import type { LocationSnapshot } from './locations';
import { locationReady } from './locations';
import {
  captureAccountCacheScope, readAccountCache, writeAccountCache, removeAccountCache,
  type AccountCacheScope,
} from '../utils/account-cache';

export interface CheckinLocationPayload {
  latitude: number;
  longitude: number;
  source: LocationSnapshot['source'];
  name?: string | null;
  address?: string | null;
  accuracyMeters?: number | null;
  capturedAt: string;
}

export interface CreateCheckinInput {
  activityId: string;
  /** M13-BE-01：日记标题，CHECKIN 必填 1–40 字 */
  title: string;
  text?: string;
  fileIds?: string[];
  batchId?: string;
  bookId?: string;
  location?: CheckinLocationPayload;
}

export interface CheckinResult {
  id: string;
  versionId: string;
  targetDate: string;
  submittedAt: string;
  status: string;
}

export interface AudioContentPart extends ContentPart {
  minDurationMs?: number;
  maxDurationMs?: number;
}

export interface CheckinContentRule extends ContentRule {
  video?: ContentPart;
  location?: ContentPart;
  audio?: AudioContentPart;
}

export const DEFAULT_AUDIO_MIN_MS = 3000;
export const DEFAULT_AUDIO_MAX_MS = 600_000;

export const audioCopy = {
  purpose: '录音仅用于本活动打卡凭证与历史回听。',
  tip: '提交成功后可在打卡历史中播放。',
  permissionDenied: '无法使用麦克风。请在系统设置中允许微信使用麦克风后重试。',
  uploadFailed: '录音上传失败，请检查网络后重试',
  leaveConfirm: '录音尚未提交，离开将丢失当前录音',
  rerecordConfirm: '将新增一段录音到上传列表，是否继续？',
  audioMaxReached: '录音数量已达上限',
  privacyTitle: '录音权限说明',
  privacyBody:
    '录音需使用麦克风，音频将上传保存，供您和活动发起人回听。不授权则无法录音，仍可参与无需录音的打卡。',
} as const;

export interface CheckinDraft {
  activityId: string;
  title?: string;
  text: string;
  updatedAt: string;
}

export const CHECKIN_TITLE_MAX = 40;
export const CHECKIN_TITLE_PLACEHOLDER = '打卡';

/** PM-01 R1：去空白后 1–40 Unicode 字 */
export function validateCheckinTitle(title: string | null | undefined): string {
  const trimmed = (title || '').trim();
  if (!trimmed) return '请填写打卡标题';
  if (Array.from(trimmed).length > CHECKIN_TITLE_MAX) return '标题最多 40 字';
  return '';
}

export function displayCheckinTitle(title?: string | null): string {
  const trimmed = (title || '').trim();
  return trimmed || CHECKIN_TITLE_PLACEHOLDER;
}

export function readContentRule(activity: Activity): CheckinContentRule {
  const rules = activity.rules?.contentRule as CheckinContentRule | undefined;
  const audio = rules?.audio;
  return {
    text: rules?.text || { enabled: false, required: false, maxLength: 5000 },
    image: rules?.image || { enabled: false, required: false, maxCount: 9 },
    file: rules?.file || { enabled: false, required: false, maxCount: 5 },
    video: rules?.video,
    location: rules?.location,
    audio: audio
      ? {
          enabled: Boolean(audio.enabled),
          required: Boolean(audio.required),
          maxCount: audio.maxCount ?? 1,
          minDurationMs: audio.minDurationMs ?? DEFAULT_AUDIO_MIN_MS,
          maxDurationMs: audio.maxDurationMs ?? DEFAULT_AUDIO_MAX_MS,
        }
      : undefined,
    minimumContentTypes: rules?.minimumContentTypes ?? 1,
  };
}

export function formatDurationMs(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export function audioDurationHint(minMs: number, maxMs: number): string {
  const minSec = Math.max(0, Math.ceil(minMs / 1000));
  const maxMin = Math.max(1, Math.floor(maxMs / 60000));
  return `需 ${minSec} 秒～${maxMin} 分钟`;
}

export function checkinSuccessCopy(input: {
  bookTitle?: string | null;
  hasAudio: boolean;
  /** 同日再次有效提交（PM-02）。 */
  isRepeatSameDay?: boolean;
}): {
  title: string;
  subtitle: string;
} {
  if (input.isRepeatSameDay) {
    return {
      title: '提交成功',
      subtitle: '今日该活动已完成',
    };
  }
  if (input.bookTitle) {
    return { title: '本书打卡成功', subtitle: `《${input.bookTitle}》已记入今日打卡` };
  }
  if (input.hasAudio) {
    return { title: '打卡成功', subtitle: '录音已提交' };
  }
  return { title: '打卡成功', subtitle: '提交已记入今日打卡' };
}

export function readLastCheckinTargetDate(activityId: string, scope = captureAccountCacheScope()): string | null {
  const value = readAccountCache<unknown>('checkin-last-target', activityId, scope);
  return typeof value === 'string' && value ? value : null;
}

export function writeLastCheckinTargetDate(activityId: string, targetDate: string, scope: AccountCacheScope | null): boolean {
  return writeAccountCache('checkin-last-target', activityId, targetDate, scope);
}

export function summarizeCheckinRules(activity: Activity): string[] {
  const rules = activity.rules;
  if (!rules) return ['活动规则以服务端为准'];
  const content = readContentRule(activity);
  const parts: string[] = [];
  if (content.text.enabled) parts.push(content.text.required ? '文字（必填）' : '文字');
  if (content.image.enabled) parts.push(content.image.required ? '图片（必填）' : '图片');
  if (content.file.enabled) parts.push(content.file.required ? '文件（必填）' : '文件');
  if (content.video?.enabled) parts.push(content.video.required ? '视频（必填）' : '视频');
  if (content.audio?.enabled) parts.push(content.audio.required ? '录音（必填）' : '录音');
  if (content.location?.enabled) parts.push(content.location.required ? '位置（必填）' : '位置');
  const lines = [
    `频率：${rules.frequencyType}`,
    `每日上限：${rules.dailySubmissionLimit} 次`,
  ];
  if (rules.dailyStartTime && rules.dailyEndTime) {
    lines.push(`每日时段：${rules.dailyStartTime}–${rules.dailyEndTime}`);
  }
  lines.push(`内容：${parts.length ? parts.join(' / ') : '无'}；至少 ${content.minimumContentTypes} 类`);
  lines.push('剩余次数以服务端并发结果为准；达上限返回「今日打卡次数已达上限」。');
  return lines;
}

export function validateCheckinDraft(input: {
  activity: Activity;
  title?: string;
  text: string;
  fileIds: string[];
  imageCount: number;
  fileCount: number;
  videoCount: number;
  attachmentsReady: boolean;
  videoReady: boolean;
  location: LocationSnapshot | null;
  locationEnabled: boolean;
  locationRequired: boolean;
  audioCount?: number;
  audioReady?: boolean;
  audioDurationMs?: number;
  bookId?: string | null;
  bookRequired?: boolean;
  bookOptionalVisible?: boolean;
}): { ready: boolean; reason: string } {
  if (input.activity.type !== 'CHECKIN') return { ready: false, reason: '仅学习打卡活动可提交' };
  if (input.activity.status !== 'PUBLISHED') return { ready: false, reason: '活动未发布' };
  if (!input.activity.capabilities.canSubmit) return { ready: false, reason: '当前身份不可提交' };
  const titleError = validateCheckinTitle(input.title);
  if (titleError) return { ready: false, reason: titleError };
  const content = readContentRule(input.activity);
  const text = input.text.trim();
  const audioCount = input.audioCount || 0;
  const audioReady = input.audioReady !== false;
  if (text && (!content.text.enabled || text.length > (content.text.maxLength ?? 5000))) {
    return { ready: false, reason: '文字不符合活动规则' };
  }
  if (!text && content.text.required) return { ready: false, reason: '请填写必填文字' };
  if (content.image.enabled && !input.attachmentsReady) return { ready: false, reason: '图片仍在上传中' };
  if (content.file.enabled && !input.attachmentsReady) return { ready: false, reason: '文件仍在上传中' };
  if (content.video?.enabled && !input.videoReady) return { ready: false, reason: '视频仍在上传中' };
  if (content.audio?.enabled && !audioReady) return { ready: false, reason: '录音仍在处理中' };
  if (input.imageCount && !content.image.enabled) return { ready: false, reason: '活动未启用图片' };
  if (input.fileCount && !content.file.enabled) return { ready: false, reason: '活动未启用文件' };
  if (input.videoCount && !content.video?.enabled) return { ready: false, reason: '活动未启用视频' };
  if (audioCount && !content.audio?.enabled) return { ready: false, reason: '活动未启用录音' };
  if (content.image?.required && input.imageCount < 1) return { ready: false, reason: '请上传必填图片' };
  if (content.file?.required && input.fileCount < 1) return { ready: false, reason: '请上传必填文件' };
  if (content.video?.required && input.videoCount < 1) return { ready: false, reason: '请上传必填视频' };
  if (content.audio?.required && audioCount < 1) return { ready: false, reason: '请完成录音后再提交' };
  if (content.image.enabled && input.imageCount > (content.image.maxCount ?? 9)) {
    return { ready: false, reason: '图片数量超限' };
  }
  if (content.file.enabled && input.fileCount > (content.file.maxCount ?? 5)) {
    return { ready: false, reason: '文件数量超限' };
  }
  if (content.video?.enabled && input.videoCount > (content.video.maxCount ?? 1)) {
    return { ready: false, reason: '视频数量超限' };
  }
  if (content.audio?.enabled && audioCount > (content.audio.maxCount ?? 1)) {
    return { ready: false, reason: '录音数量超限' };
  }
  if (content.audio?.enabled && audioCount > 0) {
    const minMs = content.audio.minDurationMs ?? DEFAULT_AUDIO_MIN_MS;
    const maxMs = content.audio.maxDurationMs ?? DEFAULT_AUDIO_MAX_MS;
    const duration = input.audioDurationMs || 0;
    if (duration > 0 && (duration < minMs || duration > maxMs)) {
      return {
        ready: false,
        reason: `录音时长不符合活动要求，请按提示重录后提交（${audioDurationHint(minMs, maxMs)}）`,
      };
    }
  }
  if (
    (input.imageCount > 0 || input.fileCount > 0 || input.videoCount > 0 || audioCount > 0) &&
    input.fileIds.length === 0
  ) {
    return { ready: false, reason: '附件缺少 fileId，请确认上传完成接口已返回文件 ID' };
  }
  if (input.location && !content.location?.enabled) return { ready: false, reason: '活动未启用位置' };
  if (
    !locationReady({
      enabled: Boolean(content.location?.enabled),
      required: Boolean(content.location?.required),
      snapshot: input.location,
    })
  ) {
    return { ready: false, reason: '请提供位置凭证' };
  }
  if (input.bookRequired && !input.bookId) {
    return { ready: false, reason: '请先选择本书再提交' };
  }
  const present =
    Number(Boolean(text)) +
    Number(input.imageCount > 0) +
    Number(input.videoCount > 0) +
    Number(input.fileCount > 0) +
    Number(audioCount > 0) +
    Number(Boolean(input.location));
  if (present === 0 || present < content.minimumContentTypes) {
    return { ready: false, reason: `请至少提供 ${content.minimumContentTypes} 类内容` };
  }
  return { ready: true, reason: '' };
}

export type CheckinLifecycleOperation = 'EDIT' | 'DELETE' | 'RESTORE' | 'VOID';
export type CheckinStatus = 'VALID' | 'DELETED' | 'VOIDED';

export interface EditCheckinInput {
  title?: string;
  text?: string | null;
  fileIds?: string[];
  batchId?: string;
  location?: CheckinLocationPayload | null;
  reason?: string;
}

export interface CheckinLifecycleResult {
  id: string;
  operation: CheckinLifecycleOperation;
  versionId: string | null;
  status: CheckinStatus;
}

export interface CheckinVersionLogEntry {
  operation: CheckinLifecycleOperation | 'SUBMIT';
  versionId: string | null;
  at: string;
  reason?: string;
  textPreview?: string;
  hasLocation?: boolean;
  fileCount?: number;
}

/** Local cache until M4-BE-04 detail/version APIs land. */
export interface CheckinLocalRecord {
  id: string;
  activityId: string;
  activityTitle?: string;
  versionId: string | null;
  status: CheckinStatus;
  submittedAt: string;
  deletedAt?: string | null;
  isOwner: boolean;
  isActivityOwner: boolean;
  title?: string;
  text?: string;
  location?: LocationSnapshot | null;
  fileIds?: string[];
  versions: CheckinVersionLogEntry[];
  updatedAt: string;
}

const EDIT_WINDOW_MS = 24 * 60 * 60 * 1000;
const RESTORE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export function mapCheckinError(error: unknown, hints?: { minDurationMs?: number; maxDurationMs?: number }): string {
  if (!(error instanceof AppError)) return '提交失败，请重试';
  if (error.code === 'ACTIVITY_MEMBERSHIP_REQUIRED') return '请先通过邀请加入本活动';
  if (error.code === 'CHECKIN_DAILY_LIMIT_REACHED') {
    return error.message.includes('原业务日') ? '原业务日已达上限，无法恢复' : '今日打卡次数已达上限';
  }
  if (error.code === 'AUDIO_REQUIRED') return '请完成录音后再提交';
  if (error.code === 'AUDIO_DURATION_OUT_OF_RANGE') {
    const range =
      hints?.minDurationMs != null && hints?.maxDurationMs != null
        ? `（${audioDurationHint(hints.minDurationMs, hints.maxDurationMs)}）`
        : '';
    return `录音时长不符合活动要求，请按提示重录后提交${range}`;
  }
  if (error.code === 'AUDIO_FILE_INVALID') return '录音无效或未上传完成，请重录后再试';
  if (error.code === 'BOOK_REQUIRED') return '请先选择本书再提交';
  if (error.code === 'BOOK_NOT_IN_ACTIVITY') return '该书不在本活动允许范围内，请重新选书';
  if (error.code === 'CONFLICT') return error.message || '记录状态或操作冲突';
  if (error.code === 'TIMEOUT' || error.code === 'NETWORK_ERROR') return error.message;
  return error.message || '操作失败，请重试';
}

export function canEditCheckin(record: CheckinLocalRecord, now = Date.now()): boolean {
  if (!record.isOwner || record.status !== 'VALID' || !record.submittedAt) return false;
  const submitted = Date.parse(record.submittedAt);
  return Number.isFinite(submitted) && now <= submitted + EDIT_WINDOW_MS;
}

export function canDeleteCheckin(record: CheckinLocalRecord): boolean {
  return record.isOwner && record.status === 'VALID';
}

export function canRestoreCheckin(record: CheckinLocalRecord, now = Date.now()): boolean {
  if (!record.isOwner || record.status !== 'DELETED' || !record.deletedAt) return false;
  const deleted = Date.parse(record.deletedAt);
  return Number.isFinite(deleted) && now <= deleted + RESTORE_WINDOW_MS;
}

export function canVoidCheckin(record: CheckinLocalRecord): boolean {
  return record.isActivityOwner && record.status === 'VALID';
}

export function editWindowLabel(record: CheckinLocalRecord, now = Date.now()): string {
  if (!record.submittedAt) return '编辑窗口未知';
  const remain = Date.parse(record.submittedAt) + EDIT_WINDOW_MS - now;
  if (remain <= 0) return '已超过 24 小时编辑窗口';
  const hours = Math.floor(remain / 3_600_000);
  const minutes = Math.floor((remain % 3_600_000) / 60_000);
  return `${hours}时${minutes}分后不可编辑`;
}

export function validateVoidReason(reason: string): string {
  const trimmed = reason.trim();
  if (!trimmed) return '请填写说明原因';
  if (trimmed.length > 500) return '说明原因不能超过 500 字';
  return '';
}

export const checkinDraftStore = {
  load(activityId: string, scope = captureAccountCacheScope()): CheckinDraft | null {
    const draft = readAccountCache<CheckinDraft>('checkin-draft', activityId, scope);
    return draft?.activityId === activityId && typeof draft.text === 'string' ? draft : null;
  },
  save(draft: CheckinDraft, scope: AccountCacheScope | null): boolean {
    return writeAccountCache('checkin-draft', draft.activityId, draft, scope);
  },
  clear(activityId: string, scope: AccountCacheScope | null): boolean {
    return removeAccountCache('checkin-draft', activityId, scope);
  },
};

export const checkinRecordStore = {
  load(id: string, scope = captureAccountCacheScope()): CheckinLocalRecord | null {
    const record = readAccountCache<CheckinLocalRecord>('checkin-record', id, scope);
    return record?.id === id && typeof record.activityId === 'string' ? record : null;
  },
  save(record: CheckinLocalRecord, scope: AccountCacheScope | null): boolean {
    return writeAccountCache('checkin-record', record.id, { ...record, updatedAt: new Date().toISOString() }, scope);
  },
  appendVersion(id: string, entry: CheckinVersionLogEntry, patch: Partial<CheckinLocalRecord>, scope: AccountCacheScope | null): CheckinLocalRecord | null {
    const current = checkinRecordStore.load(id, scope);
    if (!current) return null;
    const next = { ...current, ...patch, versions: [entry, ...(current.versions || [])], updatedAt: new Date().toISOString() };
    return checkinRecordStore.save(next, scope) ? next : null;
  },
};

export const checkinService = {
  create: (input: CreateCheckinInput, key: string) =>
    request<CheckinResult, CreateCheckinInput>({
      path: '/checkins',
      method: 'POST',
      data: input,
      header: { 'Idempotency-Key': key },
      showErrorToast: false,
    }),
  location: (id: string) =>
    request<Record<string, unknown>>({
      path: `/checkins/${encodeURIComponent(id)}/location`,
      showErrorToast: false,
    }),
  edit: (id: string, input: EditCheckinInput, key: string) =>
    request<CheckinLifecycleResult, EditCheckinInput>({
      path: `/checkins/${encodeURIComponent(id)}/versions`,
      method: 'POST',
      data: input,
      header: { 'Idempotency-Key': key },
      showErrorToast: false,
    }),
  remove: (id: string, reason: string | undefined, key: string) =>
    request<CheckinLifecycleResult, { reason?: string }>({
      path: `/checkins/${encodeURIComponent(id)}`,
      method: 'DELETE',
      data: reason ? { reason } : {},
      header: { 'Idempotency-Key': key },
      showErrorToast: false,
    }),
  restore: (id: string, reason: string | undefined, key: string) =>
    request<CheckinLifecycleResult, { reason?: string }>({
      path: `/checkins/${encodeURIComponent(id)}/restore`,
      method: 'POST',
      data: reason ? { reason } : {},
      header: { 'Idempotency-Key': key },
      showErrorToast: false,
    }),
  void: (id: string, reason: string, key: string) =>
    request<CheckinLifecycleResult, { reason: string }>({
      path: `/checkins/${encodeURIComponent(id)}/void`,
      method: 'POST',
      data: { reason },
      header: { 'Idempotency-Key': key },
      showErrorToast: false,
    }),
};
