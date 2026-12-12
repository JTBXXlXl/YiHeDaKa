import { request, AppError } from './http';
import { env } from '../config/env';
import { fileService, type FileAccess } from './files';
import { formatDurationMs } from './checkins';
import { resolveRemoteMediaSrc } from './profile-media';

export type HistoryScope = 'OWN' | 'VISIBLE';

export interface HistoryAudio {
  fileId: string;
  durationMs: number;
  canPlay: boolean;
}

export interface HistoryDay {
  date: string;
  recordCount: number;
  latestSubmittedAt: string | null;
}

export interface HistoryDaysPage {
  items: HistoryDay[];
  page: number;
  pageSize: number;
  hasMore: boolean;
}

export interface HistoryRecord {
  id: string;
  /** 日记标题；旧数据缺省时服务端占位「打卡」 */
  title?: string;
  activityId: string;
  activityTitle: string;
  userId: string;
  targetDate: string;
  submittedAt: string;
  status: string;
  currentVersion: number;
  summaryText: string;
  fileCount: number;
  thumbnailFileId: string | null;
  locationName: string | null;
  bookId?: string | null;
  bookTitle?: string | null;
  audio?: HistoryAudio | null;
}

export interface HistoryRecordsPage {
  items: HistoryRecord[];
  total: number;
  page: number;
  pageSize: number;
}

export interface HistoryFile {
  id: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  category: string;
  status: string;
  videoDurationMs?: number | null;
  audioDurationMs?: number | null;
  coverStatus?: string | null;
}

export interface HistoryLocation {
  name: string | null;
  source: string;
  capturedAt: string;
  address?: string | null;
  latitude?: number;
  longitude?: number;
  accuracyMeters?: number | null;
}

export interface HistoryVersion {
  id: string;
  versionNo: number;
  changeType: string;
  changeReason: string | null;
  createdAt: string;
  /** 版本级日记标题；旧版本可为 null */
  title?: string | null;
  contentText: string | null;
  bookId?: string | null;
  bookTitle?: string | null;
  audio?: HistoryAudio | null;
  files: HistoryFile[];
  location: HistoryLocation | null;
}

export interface HistoryDetail {
  id: string;
  activityId: string;
  activityTitle?: string;
  personalReading?: boolean;
  userId: string;
  targetDate: string;
  submittedAt: string;
  status: string;
  currentVersion: number;
  deletedAt: string | null;
  deleteReason: string | null;
  version: HistoryVersion;
}

export interface HistoryVersionsPage {
  items: HistoryVersion[];
  total: number;
  page: number;
  pageSize: number;
}

export interface HistoryDaysQuery {
  activityId?: string;
  scope?: HistoryScope;
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
}

export interface HistoryDayQuery {
  activityId?: string;
  scope?: HistoryScope;
  page?: number;
  pageSize?: number;
}

function qs(params: Record<string, string | number | undefined>): string {
  const parts: string[] = [];
  Object.keys(params).forEach((key) => {
    const value = params[key];
    if (value === undefined || value === '') return;
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  });
  return parts.length ? `?${parts.join('&')}` : '';
}

export function statusLabel(status: string): string {
  if (status === 'VALID') return '有效';
  if (status === 'DELETED') return '已删除';
  if (status === 'VOIDED') return '已作废';
  return status;
}

export function changeTypeLabel(changeType: string): string {
  const map: Record<string, string> = {
    CREATE: '首次提交',
    EDIT: '编辑',
    RESTORE: '恢复',
    DELETE: '删除',
    VOID: '作废',
  };
  return map[changeType] || changeType;
}

export function formatHistoryTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return iso;
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${date.getMonth() + 1}/${date.getDate()} ${hh}:${mm}`;
}

export function hasPreciseHistoryLocation(
  location: HistoryLocation | null | undefined,
): location is HistoryLocation & { latitude: number; longitude: number } {
  return Boolean(
    location && typeof location.latitude === 'number' && typeof location.longitude === 'number',
  );
}

export function absoluteAccessUrl(url: string): string {
  if (/^https?:\/\//i.test(url)) return url;
  const base = env.apiBaseUrl.replace(/\/api\/v1\/?$/, '');
  return `${base}${url.startsWith('/') ? '' : '/'}${url}`;
}

/** Resolve short-lived preview URL into an <image>-safe local/temp path. */
export async function resolvePreviewUrl(fileId: string): Promise<string> {
  const access = await fileService.access(fileId, 'PREVIEW');
  const src = await resolveRemoteMediaSrc(access.url || '');
  // 勿回退 /files/local 绝对地址：<image> 会 ERR_BLOCKED_BY_RESPONSE
  return src || '';
}

export async function resolveAudioAccess(fileId: string): Promise<FileAccess & { absoluteUrl: string }> {
  const access = await fileService.access(fileId, 'PREVIEW');
  return { ...access, absoluteUrl: absoluteAccessUrl(access.url) };
}

export function isAccessExpired(expiresAt: string | null | undefined, skewMs = 3000): boolean {
  if (!expiresAt) return true;
  const ts = Date.parse(expiresAt);
  if (!Number.isFinite(ts)) return true;
  return ts <= Date.now() + skewMs;
}

export function historyBookLabel(bookTitle?: string | null): string {
  const title = (bookTitle || '').trim();
  return title ? `《${title}》` : '';
}

/** 列表/详情展示用；无标题时占位「打卡」 */
export function historyDiaryTitle(title?: string | null): string {
  const trimmed = (title || '').trim();
  return trimmed || '打卡';
}

export function historyAudioBadge(audio?: HistoryAudio | null): string {
  if (!audio) return '';
  return `录音 ${formatDurationMs(audio.durationMs || 0)}`;
}

export function nonAudioFiles(files: HistoryFile[] | undefined | null): HistoryFile[] {
  return (files || []).filter((file) => file.category !== 'AUDIO' && !/^audio\//i.test(file.mimeType || ''));
}

export function mapAudioPlayError(error: unknown): string {
  if (error instanceof AppError) {
    if (error.code === 'RESOURCE_NOT_FOUND' || error.code === 'FORBIDDEN') {
      return '暂无权播放或资源不可用';
    }
    if (error.code === 'TIMEOUT' || error.code === 'NETWORK_ERROR') return error.message;
    return error.message || '播放失败，点击重试';
  }
  return '播放失败，点击重试';
}

export const checkinHistoryService = {
  days: (query: HistoryDaysQuery = {}) =>
    request<HistoryDaysPage>({
      path: `/checkins/history/days${qs({
        activityId: query.activityId,
        scope: query.scope || 'OWN',
        from: query.from,
        to: query.to,
        page: query.page || 1,
        pageSize: query.pageSize || 20,
      })}`,
      showErrorToast: false,
    }),
  day: (date: string, query: HistoryDayQuery = {}) =>
    request<HistoryRecordsPage>({
      path: `/checkins/history/days/${encodeURIComponent(date)}${qs({
        activityId: query.activityId,
        scope: query.scope || 'OWN',
        page: query.page || 1,
        pageSize: query.pageSize || 20,
      })}`,
      showErrorToast: false,
    }),
  detail: (id: string) =>
    request<HistoryDetail>({
      path: `/checkins/${encodeURIComponent(id)}`,
      showErrorToast: false,
    }),
  versions: (id: string, page = 1, pageSize = 20) =>
    request<HistoryVersionsPage>({
      path: `/checkins/${encodeURIComponent(id)}/versions${qs({ page, pageSize })}`,
      showErrorToast: false,
    }),
  version: (id: string, versionNo: number) =>
    request<HistoryVersion>({
      path: `/checkins/${encodeURIComponent(id)}/versions/${versionNo}`,
      showErrorToast: false,
    }),
};
