import { request, AppError } from './http';
import type { Group } from './groups';
import { canManageGroup } from './groups';
import { absoluteAccessUrl, mapAudioPlayError } from './checkin-history';
import { formatDurationMs } from './checkins';

/**
 * M11-FE-01：圈主/管理员查看成员打卡列表/详情，并播放有效录音（短期 PREVIEW）。
 * 承接 M11-SLICE-01 图文能力；播放凭证走独立 access，不落永久 URL。
 */
export interface MemberCheckinItem {
  submissionId: string;
  activityId: string;
  activityTitle: string;
  bookId: string | null;
  bookTitle: string | null;
  targetDate: string;
  submittedAt: string;
  status: string;
  recordingCount: number;
  totalAudioDurationMs: number;
  hasText: boolean;
  hasImages: boolean;
  summaryText: string | null;
  audioAvailable: boolean;
}

export interface MemberCheckinPage {
  items: MemberCheckinItem[];
  total: number;
  page: number;
  pageSize: number;
  targetUserId?: string;
  notice?: string | null;
}

export interface MemberAudioItem {
  fileId: string;
  durationMs: number;
  canPlay: boolean;
}

export interface MemberCheckinDetail {
  submissionId: string;
  activityId: string;
  activityTitle: string;
  userId: string;
  targetDate: string;
  submittedAt: string;
  status: string;
  currentVersion: number;
  contentText: string | null;
  bookId: string | null;
  bookTitle: string | null;
  recordingCount?: number;
  totalAudioDurationMs?: number;
  audios: MemberAudioItem[];
  files: Array<{
    id: string;
    originalName: string;
    mimeType: string;
    sizeBytes: number;
    category: string;
    status: string;
  }>;
  locationName: string | null;
  audioAvailable: boolean;
  notice?: string | null;
}

export interface MemberAudioAccess {
  fileId: string;
  durationMs: number;
  url: string;
  expiresAt: string;
  mode: 'PREVIEW';
  absoluteUrl: string;
}

export interface MemberCheckinQuery {
  from?: string;
  to?: string;
  activityId?: string;
  bookId?: string;
  page?: number;
  pageSize?: number;
}

export const memberCheckinCopy = {
  title: '成员打卡',
  subtitle: '翻开她在本圈留下的页码',
  empty: '该成员在本圈子暂无打卡记录',
  forbidden: '仅圈主可查看成员打卡',
  unavailable: '暂时无法加载，请稍后重试',
  noAudio: '本条无有效录音',
};

export function canViewMemberCheckins(group: Pick<Group, 'myRole' | 'status'>): boolean {
  return canManageGroup(group as Group) && group.status !== 'DISSOLVED';
}

/** 详情附件区不展示 AUDIO；播放走 audios + access。 */
export function filterMemberDetailFiles<T extends { category: string }>(files: T[]): T[] {
  return (files || []).filter((file) => String(file.category || '').toUpperCase() !== 'AUDIO');
}

export function memberAudioBadge(item: Pick<MemberCheckinItem, 'audioAvailable' | 'totalAudioDurationMs' | 'recordingCount'>): string {
  if (!item.audioAvailable) return '';
  const count = item.recordingCount || 0;
  const duration = formatDurationMs(item.totalAudioDurationMs || 0);
  if (count > 1) return `录音×${count} ${duration}`;
  return `录音 ${duration}`;
}

export function normalizeMemberAudios(audios: MemberAudioItem[] | null | undefined): MemberAudioItem[] {
  return (audios || [])
    .filter((item) => item && typeof item.fileId === 'string' && item.fileId)
    .map((item) => ({
      fileId: item.fileId,
      durationMs: Number(item.durationMs) || 0,
      canPlay: Boolean(item.canPlay),
    }));
}

export function mapMemberCheckinError(error: unknown): string {
  if (error instanceof AppError) {
    if (error.code === 'FORBIDDEN') return memberCheckinCopy.forbidden;
    if (error.code === 'RESOURCE_NOT_FOUND') return '成员或记录不存在';
    if (error.code === 'CONFLICT') return error.message || '记录当前不可查看';
    if (error.code === 'TIMEOUT' || error.code === 'NETWORK_ERROR') return error.message;
    return error.message || memberCheckinCopy.unavailable;
  }
  return memberCheckinCopy.unavailable;
}

export function mapMemberAudioAccessError(error: unknown): string {
  return mapAudioPlayError(error);
}

export async function resolveMemberAudioAccess(
  groupId: string,
  submissionId: string,
  fileId: string,
): Promise<MemberAudioAccess> {
  const access = await memberCheckinService.accessAudio(groupId, submissionId, fileId);
  return { ...access, absoluteUrl: absoluteAccessUrl(access.url) };
}

function qs(query: MemberCheckinQuery = {}): string {
  const parts: string[] = [];
  if (query.from) parts.push(`from=${encodeURIComponent(query.from)}`);
  if (query.to) parts.push(`to=${encodeURIComponent(query.to)}`);
  if (query.activityId) parts.push(`activityId=${encodeURIComponent(query.activityId)}`);
  if (query.bookId) parts.push(`bookId=${encodeURIComponent(query.bookId)}`);
  parts.push(`page=${query.page || 1}`);
  parts.push(`pageSize=${query.pageSize || 20}`);
  return `?${parts.join('&')}`;
}

export const memberCheckinService = {
  list: (groupId: string, userId: string, query: MemberCheckinQuery = {}) =>
    request<MemberCheckinPage>({
      path: `/groups/${encodeURIComponent(groupId)}/members/${encodeURIComponent(userId)}/checkins${qs(query)}`,
      showErrorToast: false,
    }),
  detail: (groupId: string, submissionId: string) =>
    request<MemberCheckinDetail>({
      path: `/groups/${encodeURIComponent(groupId)}/checkins/${encodeURIComponent(submissionId)}`,
      showErrorToast: false,
    }),
  accessAudio: (groupId: string, submissionId: string, fileId: string) =>
    request<Omit<MemberAudioAccess, 'absoluteUrl'>>({
      path: `/groups/${encodeURIComponent(groupId)}/checkins/${encodeURIComponent(submissionId)}/audio/${encodeURIComponent(fileId)}/access`,
      method: 'POST',
      showErrorToast: false,
    }),
};
